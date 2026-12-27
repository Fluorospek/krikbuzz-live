# Krikbuzz Live — System Architecture

Krikbuzz Live is a real-time, mobile-first cricket match centre engineered to deliver sub-second ball-by-ball updates, lossless reconnect catch-up, server-enforced over predictions, rate-limited AI-moderated fan chat, and strictly grounded AI match Q&A—deployable as a single-origin service that scales horizontally across multiple instances.

---

## 1. High-Level System Topology

The application runs as a **single-origin production container** (3-stage Docker build: React/Vite frontend -> TypeScript/Express backend -> non-root Node 20 runtime). Each backend replica exposes the REST API (`/api/*`), upgrades native RFC 6455 WebSocket connections (`/ws`), and serves the compiled static SPA bundle (`/app/public`) on the same port and domain—eliminating CORS overhead and cold starts.

```mermaid
flowchart TB
  subgraph Clients["Clients (Mobile & Desktop Browsers)"]
    UI["React + Vite SPA\n(useMatchStream + AuthContext)"]
  end

  subgraph Edge["HTTPS / WSS Load Balancer (Railway / Reverse Proxy)"]
    LB["Single Origin\n/ (SPA) | /api/* (REST) | /ws (WebSocket)"]
  end

  subgraph AppCluster["Horizontally Scalable App Replicas (G1)"]
    A["Backend Instance A\nExpress + Native ws Hub\n+ Simulator Loop"]
    B["Backend Instance B\nExpress + Native ws Hub\n+ Simulator Loop"]
  end

  subgraph DataPlane["Shared Data & Coordination Plane"]
    PG[("PostgreSQL 16\nUsers, Matches, Balls,\nPredictions, Chat, Summaries")]
    RD[("Redis 7\nPub/Sub (match:*:events)\nRate Limiter Lua ZSET\nSimulator Lease Lock\nActive Audience TTL")]
  end

  subgraph AI["External LLM Provider"]
    LLM["Groq (llama-3.1-8b-instant)\nor Gemini (gemini-2.5-flash-lite)"]
  end

  UI <-->|HTTPS + WSS| LB
  LB <--> A
  LB <--> B
  A <--> PG
  B <--> PG
  A <--> RD
  B <--> RD
  A -->|Sync Moderation & Q&A\nAsync Commentary & Summaries| LLM
  B -->|Sync Moderation & Q&A\nAsync Commentary & Summaries| LLM
```

### Core Stack Responsibilities

| Component | Technology | Architectural Role |
| :--- | :--- | :--- |
| **HTTP & WebSocket Server** | Node.js 20, Express 4, TypeScript, native `ws` | Single event-loop server handling REST routes, raw `/ws` upgrades, and static SPA delivery |
| **System of Record** | PostgreSQL 16 (`pg` pool + transactional SQL migrations) | Source of truth for match state, monotonic ball ledger, prediction locks/scores, chat history, and innings summaries |
| **Realtime Bus & Coordination** | Redis 7 (`ioredis` with 3 isolated connections) | Cross-instance WebSocket fan-out (Pub/Sub), atomic sliding-window rate limiting, distributed simulator lease lock, and active-audience tracking |
| **AI Adapter** | Native `fetch` -> Groq or Gemini | Synchronous chat moderation (`422`), non-blocking ball commentary, SQL-grounded match Q&A, and end-of-innings 3-highlight recaps |
| **Web Client** | React, TypeScript, Vite, Tailwind CSS v4 | Mobile-first responsive UI with resilient exponential-backoff WS reconnection (`?since=lastSeq`) and WAI-ARIA accessibility |

---

## 2. Database Schema & Integrity Guarantees

Migrations (`001_initial_schema.sql`, `002_innings_summaries.sql`) execute automatically on boot inside a PostgreSQL **advisory lock** (`pg_advisory_lock(74839201)`) and per-file transactions, preventing migration races when multiple replicas start simultaneously.

### Schema Overview

| Table | Primary / Unique Keys | Core Constraints & Indexes | Purpose |
| :--- | :--- | :--- | :--- |
| `users` | `id UUID PK`, `UNIQUE (LOWER(email))` | `role CHECK IN ('fan', 'admin')`, name length 1–80 | Case-insensitive auth & server-enforced RBAC (**M1**) |
| `matches` | `id TEXT PK` | `status CHECK`, `current_innings IN (1, 2)`, `cycle_number >= 1`, `last_seq >= 0` | Supports literal `'demo'` ID, cycle state, and row-lock target (**M2**) |
| `balls` | `id BIGSERIAL PK`, `UNIQUE (match_id, seq)` | `runs_total GENERATED ALWAYS`, `chk_balls_legal_extra`, `chk_balls_wicket_fields`; indexes on `(match_id, seq ASC)` and `(match_id, cycle_number, innings, over_number)` | Immutable delivery ledger for scoreboard math, `?since=` catch-up, and Q&A (**M2, M3, M6**) |
| `predictions` | `id BIGSERIAL PK`, `UNIQUE (user_id, match_id, cycle_number, innings, over_number)` | `bucket IN ('0-5', '6-10', '11+')`, `points_awarded IN (0, 3, 10)`; partial index `WHERE scored_at IS NULL` | One prediction per fan per over, fast unscored over lookup (**M4**) |
| `chat_messages` | `id BIGSERIAL PK` | `text` length 1–500; index on `(match_id, created_at DESC, id DESC)` | Persisted moderated fan chat (**M5**) |
| `innings_summaries` | `id BIGSERIAL PK`, `UNIQUE (match_id, cycle_number, innings)` | `highlights JSONB` | Persisted 3-highlight AI innings recaps (**G2**) |

### Monotonic `seq` + `cycle_number` for Infinite Demo Looping
When the always-live `demo` match completes its second innings and loops back to ball 1:
* `matches.cycle_number` increments (`1 -> 2 -> 3 ...`), cleanly scoping the live scoreboard, predictions, leaderboard, and innings summaries to the new match cycle without deleting historical rows.
* `matches.last_seq` **never resets**—it continues incrementing monotonically forever. Reconnecting WebSocket clients holding a prior `lastSeq` seamlessly receive every missed delivery across cycle boundaries without stalling on stale sequence cursors.

---

## 3. Cricket Engine, Concurrency & Demo Simulator (M2)

### Single-Source-of-Truth Scoreboard Math
`scoreboard.ts` derives all match statistics deterministically from the persisted `balls` rows of the active `cycle_number`, preventing counter drift:
* **Legal overs:** Only deliveries with `is_legal = true` (neither `wide` nor `noball`) advance legal ball count, formatted strictly as `${Math.floor(n / 6)}.${n % 6}` (rolling cleanly from `0.5` to `1.0`).
* **Batting & bowling attribution:** Wides do not count as balls faced by the striker; byes and leg-byes are excluded from runs conceded by the bowler; run-outs do not credit the bowler with a wicket.
* **Cricsheet normalization:** `cricsheet.loader.ts` parses a real completed T20 Cricsheet JSON file (`demo-match.json`) once into an in-memory cache—converting 0-indexed overs to 1-indexed, stripping super overs, ignoring `retired hurt` as a team wicket, and mapping wicket kinds and extras to the PostgreSQL schema constraints.

### Transactional Write Path & Post-Commit Event Bus
Every delivery—whether from the background simulator or an admin `POST /api/matches/:id/simulate` call—flows through `recordBall()` in `match.service.ts`:
1. Open a PostgreSQL transaction and acquire a row lock: `SELECT * FROM matches WHERE id = $1 FOR UPDATE`.
2. Increment `last_seq` atomically and insert the ball into `balls`.
3. Recompute active innings state from the cycle's balls to detect over completion (6th legal ball or early innings end), innings completion (all out or overs limit reached), and match completion (target chased or innings 2 finished).
4. Update `matches` (`last_seq`, `status`, `current_innings`, `target_runs`, `result_text`) and **`COMMIT`**.
5. **Strictly post-commit**, emit typed domain events (`ball_recorded`, `over_completed`, `innings_completed`, `match_reset`) on `CricketEventBus` (`cricket.events.ts`), where every listener is wrapped in async error isolation so downstream failures can never crash the match loop.

### Multi-Instance Safe Demo Simulator
* **Rate-gated Redis lease lock:** Each replica runs a recursive `setTimeout` loop (`SIMULATOR_INTERVAL_MS=2800`). Before bowling, it executes `SET krikbuzz:sim:demo:tick <uuid> PX <intervalMs - 200> NX`. Only the single replica that wins the lease bowls; the lease intentionally expires just before the next tick window so a peer replica cannot double-bowl 100ms later, while a Lua token-verified `DEL` releases the lease immediately on error.
* **Stateless PostgreSQL cursor:** The simulator holds no delivery index in RAM. Each tick derives the replay index from PostgreSQL (`getInningsBallCount`) and derives `overNumber`/`ballInOver` directly from live `activeInnings.legalBalls`, keeping Cricsheet replay ticks and custom admin `/simulate` injections strictly aligned.

---

## 4. Real-Time WebSocket Hub & Multi-Instance Scaling (M3 + G1)

### Native RFC 6455 Upgrade & Room Management
`ws.hub.ts` attaches to the shared HTTP server using `new WebSocketServer({ noServer: true })` and handles `upgrade` events on `/ws?matchId=<id>&since=<seq>`:
* Validates `matchId` and non-negative integer `since` (`HTTP 400` on malformed input) and verifies match existence (`HTTP 404`) before completing the WebSocket handshake.
* Serializes each broadcast frame **once per match room**, prunes dead connections via a 30-second `ping`/`pong` heartbeat, and terminates slow consumers whose `ws.bufferedAmount` exceeds `1 MB`.

### Race-Free 4-Phase Reconnect Catch-Up State Machine
A naive "query DB, then subscribe" pattern risks dropping deliveries bowled during the SQL query, while "subscribe, then send live immediately" risks delivering ball `55` before historical balls `51–54`. Every connecting socket with `?since=<seq>` executes four ordered phases:

```mermaid
sequenceDiagram
  participant Client as Reconnecting Client (?since=50)
  participant Hub as ws.hub.ts (Instance A)
  participant DB as PostgreSQL (balls)
  participant Live as Live Match Stream

  Client->>Hub: Upgrade /ws?matchId=demo&since=50
  Note over Hub: Phase 1: Register socket in room<br/>mode = "buffering", lastSentBallSeq = 50
  Hub->>DB: SELECT * FROM balls WHERE seq > 50 ORDER BY seq ASC
  Live-->>Hub: Ball seq=53 arrives during DB query
  Note over Hub: Buffered in client.buffer[] (not sent yet)
  DB-->>Hub: Rows seq=51, 52, 53
  Note over Hub: Phase 2: Send seq=51, 52, 53<br/>Advance lastSentBallSeq = 53
  Hub-->>Client: ball seq=51, 52, 53
  Note over Hub: Phase 3 (Synchronous): Drain client.buffer[]<br/>Drop seq=53 (<= 53), forward any newer seq
  Note over Hub: Phase 4: Flip mode = "live"
  Live-->>Hub: Ball seq=54
  Hub-->>Client: ball seq=54
```

### Horizontal Fan-Out via Redis Pub/Sub (G1)
`db/redis.ts` maintains three dedicated `ioredis` clients (`family: 0` for IPv4/IPv6 dual-stack cloud networks):
1. **`redis`:** Regular commands (`PING`, simulator lease lock, rate-limiter Lua script, active-audience TTL).
2. **`redisPub`:** Dedicated Pub/Sub publisher.
3. **`redisSub`:** Dedicated pattern subscriber (`PSUBSCRIBE match:*:events`, `maxRetriesPerRequest: null`).

When `publishMatchEvent(matchId, event)` runs on Instance A:
* **Local fast path:** Instance A immediately fans out to its locally connected WebSocket clients (`<1ms`).
* **Cross-instance fan-out:** Instance A publishes `{ originInstanceId, matchId, event }` to `match:{matchId}:events`. Instance B receives the `pmessage` and fans out to its local sockets; Instance A ignores envelopes matching its own `env.INSTANCE_ID` to prevent duplicates.

### Standardized WebSocket Event Contract

| `type` | Trigger | Payload Summary |
| :--- | :--- | :--- |
| `ball` | `ball_recorded` / catch-up | `matchId`, `seq` (monotonic int), `cycleNumber`, `ball`, optional live `scoreboard` |
| `commentary` | Async AI commentary finished | `matchId`, `seq`, `commentary` (single line) |
| `chat` | Accepted fan chat message | `matchId`, `message { id, userId, userName, text, createdAt }` |
| `leaderboard` | `over_completed` scoring | `matchId`, `cycleNumber`, `innings`, `overNumber`, `runsInOver`, `actualBucket`, `scoredCount`, `leaderboard[]` |
| `innings_summary` | `innings_completed` recap | `matchId`, `cycleNumber`, `innings`, `summary`, `highlights[3]` |
| `match_reset` | `demo` cycle rollover | `matchId`, `previousCycle`, `newCycle`, `match` |

---

## 5. Predictions & Auto-Scoring Architecture (M4)

* **Race-free over locking (`FOR SHARE` vs `FOR UPDATE`):** `createPrediction()` runs inside a transaction that acquires `SELECT ... FROM matches WHERE id = $1 FOR SHARE`. Multiple fans submit predictions concurrently without blocking one another, while `recordBall()`'s `FOR UPDATE` lock strictly serializes ball 1 of an over against late prediction requests. If any delivery exists with `over_number >= input.over` (or the innings/match has ended), the server rejects with HTTP `409`.
* **One prediction per fan per over:** Enforced by `uq_predictions_user_over`, mapping PostgreSQL error `23505` cleanly to HTTP `409`.
* **Idempotent SQL auto-scoring:** On `over_completed`, `scorePredictionsForOver()` computes the actual bucket (`0-5`, `6-10`, `11+`), executes a single `UPDATE predictions ... WHERE scored_at IS NULL` awarding `10` (exact), `3` (adjacent), or `0` (opposite), queries the updated ranked leaderboard, and broadcasts a `leaderboard` WebSocket event.

---

## 6. Fan Chat, Atomic Rate Limiting & AI Pipeline (M5, M6, G2)

### Chat Write Pipeline (`POST /api/matches/:id/chat`)
Requests pass through ordered gates so spam floods never burn LLM tokens, flaky retries never duplicate messages, and abusive messages never touch storage or WebSockets:
1. **Auth, sanitization & idempotency:** Verify Bearer JWT (`401`), strip invisible/BiDi/control characters in Zod (`400`), verify match existence (`404`), and return existing active messages for matching `clientMessageId` without consuming quota (`200`; `410` if soft-deleted by an admin).
2. **Fail-closed Redis guards (`503` on Redis outage, `chat.ratelimit.ts`):**
   * Active mute check (`krikbuzz:mute:chat:{matchId}:{userId}`, `429`).
   * Atomic dual sliding-window Lua script enforcing **5 msgs / 10s per match** and **15 msgs / 10s globally per user** using Redis server `TIME`, returning `Retry-After` and `X-RateLimit-*` headers on both `201` and `429`.
   * Exact-duplicate normalized text throttle (**15s** window per user per match, `429`).
3. **Synchronous 3-tier AI moderation (`moderation.service.ts`):**
   * *Tier 1 (sub-ms rules):* `NFKC`, diacritic/invisible stripping, expanded leetspeak mapping, and collapsed obfuscation checks catch explicit threats, slurs, profanity, and scam/shortened URLs.
   * *Best-effort verdict cache:* SHA-256 keyed Redis cache (`15m` TTL) for prior LLM verdicts only.
   * *Tier 2 (synchronous LLM JSON classifier):* Sends fan text as JSON payload (`maxTokens: 512`, `temperature: 0`), allowing cricket sports metaphors while blocking personal harassment, hate speech, profanity, and scams. Gemini `SAFETY` blocks are caught via `LlmSafetyBlockError`.
   * *Tier 3 (degraded-mode fallback):* Runs only when the LLM is unconfigured, in cooldown, or errors out—catching dehumanization, exclusion, threats, and external links while keeping cricket metaphors allowed.
   * Blocked messages return **HTTP `422`** with zero DB insert or WS broadcast and record moderation strikes (**3 blocks in 60s → 60s temporary mute**).
4. **Single-CTE persistence & Pub/Sub fan-out:** Accepted messages insert into `chat_messages` joined against `users` for fresh `userName`/`userRole` (plus optional `replyTo` preview) and broadcast `{ type: 'chat', ... }` via `publishMatchEvent`.

### Pagination, Reactions & Admin Moderation Ops
* **Cursor pagination (`GET /api/matches/:id/chat`):** Deterministic monotonic `id` cursors (`beforeId` / `afterId`, `hasMore`, `oldestId`, `newestId`) with `optionalAuth` enriching per-user `reactedByMe` flags in a single batched `chat_reactions` query.
* **Emoji reactions (`POST /api/matches/:id/chat/:messageId/reactions`):** Atomic toggle over 6 single-codepoint emojis (`🔥`, `👏`, `😱`, `😂`, `🏏`, `💔`), rate-limited (`20 / 10s`, fail-closed `503`), broadcast via `chat_reaction` WS events without leaking `reactedByMe`.
* **Admin-only delete & mute:** `DELETE /api/matches/:id/chat/:messageId` (`requireRole('admin')`) soft-deletes rows and broadcasts `chat_deleted` so clients remove the message and scrub child reply previews; `POST`/`DELETE /api/matches/:id/chat/mutes` manage temporary Redis mutes (`60..86400s`).
* **Frontend timeline:** `FanChatPanel` groups consecutive messages with deterministic colored initials avatars and interleaves wicket/end-of-over divider chips from live `balls` without persisting extra rows.

### Non-Blocking AI Ball Commentary (M6a)
* `commentary.service.ts` attaches a fire-and-forget listener to `ball_recorded` so commentary generation never adds latency to HTTP `/simulate` or WebSocket `ball` delivery.
* The LLM receives **only** the single delivery's structured JSON fields (strictly forbidding invented scores, fielders, or shot zones) and returns one broadcast sentence (`maxTokens: 70`, single-line sanitized).
* **24/7 quota & burst protection:**
  * WebSocket connections, 30s heartbeats, and REST reads refresh `krikbuzz:active:match:{matchId}` (`90s` TTL). Unattended overnight `demo` balls skip the LLM and write a deterministic data-only line.
  * In-flight concurrency cap (`MAX_IN_FLIGHT_LLM = 2`), minimum pacing gap (`MIN_LLM_COMMENTARY_GAP_MS = 2200ms`), and a `20s` cooldown on upstream `429` prevent rapid admin bursts from starving synchronous moderation (`M5`) or Q&A (`M6b`).
* Once generated, commentary updates `balls.commentary` and broadcasts `{ type: "commentary", seq, commentary }`.

### SQL-Grounded "Ask the Match" (M6b) & Innings Summaries (G2)
* **Zero-arithmetic LLM grounding (`ask.service.ts`):** On `POST /api/matches/:id/ask`, the server queries PostgreSQL and deterministically pre-computes a compact `MATCH_DATA_JSON` snapshot containing overall leaders (`topScorers`, `topWicketTakers`, `bestEconomyBowlers`, `highestScoringOver`, `mostSixes`, `mostFours`), complete innings batting/bowling tables, fall of wickets, extras, recent 12 deliveries, and innings summaries. The LLM (`temperature: 0`) is strictly forbidden from using outside world knowledge—even for recognizable real players—and refuses any question not supported by `MATCH_DATA_JSON`.
* **Innings summaries (`summary.service.ts`):** On `innings_completed`, an async listener feeds the completed innings' SQL stats to `generateJson()` validated against a Zod schema enforcing `highlights.length === 3`, upserts into `innings_summaries`, and broadcasts `innings_summary` live.

---

## 7. Frontend Client Architecture (M7)

* **Session hydration (`AuthContext.tsx`):** Restores JWTs from `localStorage`, validates via `GET /api/auth/me` (clearing `401`/`403` tokens while preserving sessions across transient network blips), and provides an accessible Escape-dismissible `AuthModal`.
* **Resilient stream synchronization (`useMatchStream.ts`):**
  1. Hydrates initial scoreboard, cycle deliveries, leaderboard, and chat in parallel via REST.
  2. Immediately opens `/ws?matchId=demo&since=<initialSeq>` so deliveries bowled between HTTP hydration and WS open are never lost.
  3. Merges all 6 WS event types idempotently—including a `pendingCommentaryRef` buffer in case a `commentary` frame arrives before its `ball` frame, and a `250ms` debounced `GET /api/matches/:id` refresh after bursts of caught-up historical balls.
  4. Handles browser `online`/`offline` events and exponential backoff (`1s -> 2s -> 4s -> 8s -> 10s` + jitter), automatically re-syncing missed balls via `?since=lastSeq` and refreshing missed chat/leaderboard state on reconnect.
* **Responsive & accessible UI:** Mobile (`< lg`) renders a sticky scoreboard + fixed bottom tab bar (`Live`, `Predict`, `Chat`, `Ask AI`); Desktop (`lg+`) renders a 2-column stadium dashboard keeping commentary/scorecard continuously visible alongside interactive tabs. Includes skip-to-content link, WAI-ARIA `tablist`/`tab`/`tabpanel` with `ArrowLeft`/`ArrowRight` keyboard support, `aria-live="polite"` ball announcements, and explicit loading/empty/error states.

---

## 8. Security & Failure-Mode Matrix

### Security Controls
* **RBAC & privilege escalation:** Signup ignores any client-supplied `role` field and hardcodes `'fan'`; admin routes require `requireAuth` + `requireRole('admin')`.
* **Input & payload safety:** All REST bodies, query params, and LLM JSON outputs are validated with Zod; Express limits JSON payloads to `100kb`; all SQL uses parameterized `$1..$N` queries.
* **Headers & container hardening:** Helmet sets strict CSP (`connectSrc: ["'self'", "ws:", "wss:"]`); production Docker stage runs as unprivileged `USER node` with devDependencies pruned.

### Failure Modes & Graceful Degradation

| Failure Scenario | System Behavior & Recovery |
| :--- | :--- |
| **Fan loses mobile network for 30s** | Client displays `Offline` badge; upon reconnect, opens `/ws?matchId=demo&since=<lastSeq>`. Server 4-phase catch-up replays all missed deliveries in order before resuming live fan-out. |
| **LLM rate limit (`429`) or provider outage** | Commentary enters 20s cooldown and uses deterministic data-only templates; Innings Summary uses stat-backed 3-highlight fallback; Ask the Match uses deterministic SQL fallback; Chat Moderation falls back to Tier 1 + Tier 3 harassment guards. |
| **One backend replica crashes (G1)** | Load balancer routes reconnects to surviving replica; surviving replica acquires the Redis simulator lease lock on the next tick window (`<= 2.8s`) and continues uninterrupted. |
| **Slow / stalled WebSocket client** | Heartbeat (`30s`) drops silent sockets; `bufferedAmount > 1 MB` or catch-up buffer `> 500` events terminates the stalled socket so one slow client cannot backpressure the room. |
| **Unknown `/api/*` request in single-origin mode** | Explicit `/api` 404 middleware sits *before* the SPA static/fallback handler so missing API endpoints always return JSON `404` rather than `index.html`. |

---

## 9. Key Architectural Tradeoffs

| Decision | Chosen Approach | Alternative Considered | Rationale |
| :--- | :--- | :--- | :--- |
| **WebSocket layer** | Native `ws` (`noServer: true`) | Socket.IO | Automated test contract requires raw RFC 6455 `/ws?matchId=&since=` JSON frames; native `ws` avoids protocol framing overhead and gives full upgrade/backpressure control. |
| **Database access** | Raw `pg` pool + SQL migrations | Prisma / TypeORM | Zero engine binary bloat in Docker, explicit `FOR UPDATE` / `FOR SHARE` row locking, `pg_advisory_lock` migrations, and clean SQL aggregations. |
| **Deployment topology** | Single-origin 3-stage Docker container | Split Vercel frontend + separate API host | Single HTTPS/WSS URL eliminates CORS preflight issues, cookie/CSP friction, and keeps Railway deploys atomic. |
| **Simulator scheduling** | Recursive `setTimeout` + Redis `SET NX PX` lease | BullMQ / external cron | Zero extra queue tables or worker processes to deploy while guaranteeing single-leader execution across 2+ replicas. |
| **Match Q&A (M6b)** | Pre-computed SQL ground-truth JSON -> LLM | Sending raw ball array to LLM | Eliminates LLM arithmetic hallucinations, keeps prompts compact/fast, and enables strict refusal of out-of-scope questions. |

---

## 10. End-to-End Verification

The repository includes an automated contract audit suite (`backend/scripts/verify-contract.ts`, run via `npm run verify:contract`) that verifies every requirement directly against either local instances or the live Railway URL:
* `HEALTH` + `M7-WEB`: `/api/health`, SPA HTML shell, and JSON `/api/*` 404 boundary.
* `M1`–`M2`: Signup escalation block, fan `403` vs admin `201` on `/simulate`, automatic `demo` ticking (`<= 3s`), illegal-wide overs formatting, and `/balls?since=` contiguity.
* `M3` & `G1`: Sub-second WS fan-out, disconnect/reconnect `?since=` ordering with zero gaps or duplicates, and cross-instance `Instance B -> Instance A` Pub/Sub verification using the `docker compose --profile scale` 2-replica profile.
* `M4`–`M6` & `G2`: Real-time over-start locking (`409`), duplicate rejection (`409`), `10/3/0` auto-scoring, concurrent 6-message rate-limit burst (`5x201 + 1x429`), `422` AI abuse blocking with zero DB/WS leakage, non-blocking commentary, grounded vs refused `/ask` queries, and 3-highlight innings summaries.