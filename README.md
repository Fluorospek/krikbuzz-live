# Krikbuzz Live

A real-time, mobile-first cricket match centre powered by native WebSockets, Redis Pub/Sub, PostgreSQL, and AI commentary, moderation, and match Q&A. Built to deliver ball-by-ball updates in under a second, catch up disconnected fans without missing a delivery, and scale horizontally across multiple instances.

## Live Demo

* **Live URL:** `https://krikbuzz-live-production-1ed14b9b.up.railway.app/`
* **Always-Live Match ID:** `demo` (real Cricsheet T20 match replay ticking every ~2.8 seconds and looping continuously)
* **Guest Access:** Open the live link directly to watch the scoreboard, commentary, scorecard, and leaderboard. Sign up as a fan in one click to predict overs, join fan chat, and use **Ask the Match**.

---

## Requirements Coverage

| ID | Feature | Status | Implementation Highlights |
| :--- | :--- | :--- | :--- |
| **M1** | Auth & Roles | Complete | JWT Bearer auth (`signup`, `login`, `/me`), `bcryptjs` hashing, case-insensitive unique emails, server-enforced `fan`/`admin` RBAC, privilege-escalation guard on signup |
| **M2** | Live Feed & Cricket Math | Complete | Monotonic `seq` ledger in PostgreSQL, legal-ball-only overs (`0.5` -> `1.0`), CRR/RRR, batter/bowler scorecards, fall of wickets, looping Cricsheet `demo` simulator (<= 3s), admin-only `/simulate` |
| **M3** | Realtime & Catch-Up | Complete | Native RFC 6455 WebSocket hub (`/ws?matchId=&since=`), sub-second fan-out, 4-phase per-socket catch-up buffer preventing reconnect gaps/duplicates, 30s heartbeat |
| **M4** | Over Predictions & Leaderboard | Complete | `0-5`, `6-10`, `11+` buckets, `FOR SHARE` over-start locking, DB uniqueness (1 per fan per over), atomic SQL auto-scoring (`10` exact / `3` adjacent / `0` opposite), live WS leaderboard updates |
| **M5** | Fan Chat, Rate Limit & AI Moderation | Complete | Real-time persisted chat, atomic Redis Lua sliding-window rate limiter (`5 msgs / 10s` -> HTTP `429` + `Retry-After`), synchronous two-tier AI moderation blocking abuse with HTTP `422` before DB/WS |
| **M6** | AI Commentary & Ask the Match | Complete | Non-blocking async single-line ball commentary strictly from ball JSON with 24/7 quota gating; SQL-grounded `/ask` refusing out-of-scope questions with zero hallucination |
| **M7** | Mobile-First UI & Accessibility | Complete | Responsive React + Tailwind match centre (mobile bottom tabs / desktop 2-column dashboard), single-origin SPA, skeleton/empty/error states, `aria-live="polite"` score updates, keyboard tab navigation |
| **G1** | Multi-Instance WS Scaling | Complete | Dedicated `redisPub`/`redisSub` fan-out across 2+ instances, `X-Instance-Id` observability, Redis `SET NX PX` simulator lease lock, `pg_advisory_lock` safe migrations, 2-instance Compose `scale` profile |
| **G2** | AI Innings Summaries | Complete | Async end-of-innings summary + strictly 3 data-backed highlights persisted to `innings_summaries` and broadcast live via WebSocket |

---

## Architecture & Engineering Decisions

* **Single-Origin Production Deployment:** A 3-stage root `Dockerfile` builds the Vite React SPA and TypeScript Express backend into one minimal non-root Node 20 runtime container. Express serves `/api/*`, upgrades `/ws`, and serves the static SPA bundle from the same HTTPS origin—eliminating CORS friction and cold starts.
* **Race-Free WebSocket Reconnect Catch-Up (`M3`):** Reconnecting sockets at `/ws?matchId=<id>&since=<seq>` follow a 4-phase state machine:
  1. Register in `buffering` mode and subscribe to the match room *before* querying PostgreSQL.
  2. Stream all persisted rows with `seq > since` ordered ascending.
  3. Synchronously drain the per-socket live buffer while dropping any `seq <= lastSentBallSeq`.
  4. Switch to direct live fan-out.
* **Monotonic `seq` + `cycle_number` Looping:** When the `demo` Cricsheet replay finishes and loops, `matches.cycle_number` increments (starting a clean scoreboard, predictions cycle, and innings summaries) while `matches.last_seq` continues climbing monotonically so reconnecting clients never get stuck on a stale cursor.
* **Multi-Instance Safety (`G1`):**
  * Three isolated Redis connections (`redis` for commands/locks/rate limits, `redisPub` for publishing, `redisSub` for pattern subscription `match:*:events`) with origin-instance deduplication.
  * Rate-gated Redis lease lock (`SET krikbuzz:sim:demo:tick ... NX PX`) ensures only one replica bowls a `demo` delivery per tick window.
  * Transactional `SELECT ... FOR UPDATE` on `matches` serializes `seq` increments; `SELECT ... FOR SHARE` on predictions allows concurrent fan submissions while locking strictly against ball 1 of an over.
* **AI Reliability & Quota Protection (`M5`, `M6`, `G2`):**
  * Provider-agnostic LLM adapter supporting **Groq** (`llama-3.1-8b-instant`) and **Gemini** (`gemini-2.5-flash-lite`) with `AbortController` timeouts and Zod JSON validation.
  * Commentary runs strictly asynchronously after WebSocket ball broadcast, gated by a 90s Redis active-audience heartbeat and a minimum pacing interval so unattended 24/7 play or admin bursts never starve synchronous moderation (`M5`) or Q&A (`M6b`).
  * **Ask the Match** computes all rankings, totals, economy rates, and overs deterministically from PostgreSQL first—the LLM never performs arithmetic and explicitly refuses questions outside the stored match JSON.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend** | Node.js 20, Express 4, TypeScript, native `ws`, Zod, `bcryptjs`, `jsonwebtoken` |
| **Database** | PostgreSQL 16 (`pg` connection pool + transactional SQL migrations) |
| **Realtime & Coordination** | Redis 7 (`ioredis` — Pub/Sub, Lua sliding-window rate limiter, simulator lease lock) |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons |
| **AI / LLM** | Groq (`llama-3.1-8b-instant`) or Google Gemini (`gemini-2.5-flash-lite`) |
| **Infrastructure** | Docker (3-stage multi-stage build), Docker Compose, Railway |

---

## Repository Structure

```text
krikbuzz-live/
├── Dockerfile                        # 3-stage build: frontend -> backend -> single-origin runner
├── docker-compose.yml                # Postgres 16, Redis 7 + optional 2-instance "scale" profile
├── .env.example                      # Environment variable template
├── backend/
│   ├── scripts/
│   │   └── verify-contract.ts        # Unified end-to-end contract audit (M1-M7, G1, G2)
│   └── src/
│       ├── config/env.ts             # Startup Zod environment validation
│       ├── data/demo-match.json      # Official Cricsheet T20 match replay data
│       ├── db/                       # Pool, Redis clients, advisory-locked migrations & seeds
│       ├── middleware/auth.ts        # Bearer JWT + fan/admin RBAC middleware
│       └── modules/
│           ├── auth/                 # Signup, login, /me
│           ├── cricket/              # Cricsheet loader, scoreboard engine, recordBall, simulator
│           ├── realtime/             # Native ws hub (4-phase catch-up) & Redis Pub/Sub bridge
│           ├── predictions/          # Over-locked predictions, SQL auto-scoring, leaderboard
│           ├── chat/                 # Fan chat persistence & atomic Lua sliding-window limiter
│           └── ai/                   # LLM adapter, moderation (422), commentary, /ask, summaries
└── frontend/
    └── src/
        ├── context/AuthContext.tsx   # Session hydration & auth modal state
        ├── hooks/useMatchStream.ts   # Resilient reconnecting WS hook (?since=lastSeq)
        ├── lib/api.ts                # Typed fetch client preserving HTTP error details
        └── components/               # Scoreboard, Commentary/Scorecard, Predictions, Chat, Ask AI
```

---

## API & WebSocket Contract

### REST Endpoints

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Verifies Postgres + Redis; returns `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | `{ email, password, name }` -> `201` `{ token, user }` (always role `fan`) |
| `POST` | `/api/auth/login` | Public | `{ email, password }` -> `200` `{ token, user }` |
| `GET` | `/api/auth/me` | Bearer | Returns authenticated user profile |
| `GET` | `/api/matches` | Public | Lists matches with live scoreboard snapshots |
| `GET` | `/api/matches/:id` | Public | Full scoreboard, batter/bowler stats, FOW, next predictable over & innings summaries |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [...] }` strictly after `seq` in ascending order |
| `POST` | `/api/matches/:id/simulate` | Admin | Advances next replay ball (empty body `{}`) or records a custom delivery (`403` for fans) |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); `409` if over started or duplicate |
| `GET` | `/api/matches/:id/leaderboard` | Optional | Live cycle leaderboard (`+ myPredictions` when authenticated) |
| `GET` | `/api/matches/:id/chat` | Public | Latest chat messages (chronological) |
| `POST` | `/api/matches/:id/chat` | Bearer | `{ text }` -> `201` (rate-limited `5/10s` -> `429`, AI-moderated -> `422`) |
| `POST` | `/api/matches/:id/ask` | Bearer | `{ question, history? }` -> `{ matchId, answer, status, source, asOf, citations, followUps, verified }` (rate-limited `20/min` -> `429`, grounded strictly in stored SQL match data) |
| `GET` | `/api/matches/:id/summaries` | Public | Persisted AI innings summaries with 3 highlights |

### WebSocket Stream

* **Endpoint:** `ws(s)://<host>/ws?matchId=<id>&since=<seq>`
* **Event Types:**
  * `ball`: `{ "type": "ball", "matchId": "demo", "seq": 42, "cycleNumber": 1, "ball": {...}, "scoreboard": {...} }`
  * `commentary`: `{ "type": "commentary", "matchId": "demo", "seq": 42, "commentary": "..." }`
  * `chat`: `{ "type": "chat", "matchId": "demo", "message": { "id", "userId", "userName", "text", "createdAt" } }`
  * `leaderboard`: `{ "type": "leaderboard", "matchId": "demo", "innings", "overNumber", "runsInOver", "actualBucket", "leaderboard": [...] }`
  * `innings_summary`: `{ "type": "innings_summary", "matchId": "demo", "innings", "summary", "highlights": [...] }`
  * `match_reset`: `{ "type": "match_reset", "matchId": "demo", "previousCycle", "newCycle", "match": {...} }`

---

## Local Development

### Prerequisites
* Node.js 20+
* Docker & Docker Compose

### 1. Start PostgreSQL and Redis
```bash
docker compose up -d
```

### 2. Configure Environment Variables
Copy `.env.example` to `backend/.env` and set either `GROQ_API_KEY` or `GEMINI_API_KEY`:

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string |
| `DATABASE_SSL` | No | `false` | Enable TLS for managed Postgres (`true`/`false`) |
| `REDIS_URL` | Yes | — | Redis connection string |
| `JWT_SECRET` | Yes | — | Signing secret (min 32 characters) |
| `ADMIN_EMAIL` | No | `admin@krikbuzz.live` | Auto-seeded admin login email |
| `ADMIN_PASSWORD` | Yes | — | Auto-seeded admin password (min 8 chars) |
| `LLM_PROVIDER` | No | `auto` | `auto` (prefers Groq, then Gemini), `groq`, `gemini`, or `none` |
| `GROQ_API_KEY` | Optional* | — | Groq API key (`llama-3.1-8b-instant`) |
| `GEMINI_API_KEY` | Optional* | — | Google Gemini API key (`gemini-2.5-flash-lite`) |
| `SIMULATOR_INTERVAL_MS` | No | `2800` | Interval between automatic `demo` deliveries |

*\*At least one of `GROQ_API_KEY` or `GEMINI_API_KEY` is required for live LLM moderation, commentary, Q&A, and innings summaries.*

### 3. Run Backend & Frontend
In Terminal 1:
```bash
cd backend
npm install
npm run dev
```
*(Migrations, admin seeding, and `demo` Cricsheet seeding run automatically on startup.)*

In Terminal 2:
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` (Vite proxies `/api` and `/ws` directly to `http://localhost:4000`).

---

## Verification & Multi-Instance Scaling Audit

### Run the Unified Contract Audit (M1–M7 & G2)
Run against a local server or directly against the live Railway deployment:

```bash
cd backend
# Local
npm run verify:contract

# Live HTTPS/WSS URL (Bash)
BASE_URL="https://YOUR_LIVE_URL.up.railway.app" ADMIN_PASSWORD="YOUR_ADMIN_PASSWORD" npm run verify:contract
```

```powershell
# Live HTTPS/WSS URL (PowerShell)
$env:BASE_URL="https://YOUR_LIVE_URL.up.railway.app"; $env:ADMIN_PASSWORD="YOUR_ADMIN_PASSWORD"; npm run verify:contract
```

### Verify 2-Instance Redis Pub/Sub Scaling (G1)
Launch two production containers (`app-1` on `:4001`, `app-2` on `:4002`) sharing Postgres and Redis, then run the full 11/11 cross-instance audit:

```bash
docker compose --profile scale up --build -d

cd backend
BASE_URL="http://localhost:4001" INSTANCE_B_URL="http://localhost:4002" ADMIN_PASSWORD="ChangeMeAdmin123!" npm run verify:contract

# Cleanup scale containers
cd ..
docker compose --profile scale stop app-1 app-2 && docker compose --profile scale rm -f app-1 app-2
```