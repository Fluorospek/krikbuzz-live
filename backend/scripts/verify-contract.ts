import 'dotenv/config';
import crypto from 'crypto';
import WebSocket from 'ws';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_BASE = BASE_URL.replace(/^http/, 'ws');
const INSTANCE_B_URL = process.env.INSTANCE_B_URL?.trim().replace(/\/$/, '') || null;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'OkPassword@123';

type Bucket = '0-5' | '6-10' | '11+';
type AuditStatus = 'PASS' | 'FAIL' | 'SKIP';

interface AuditResult {
    id: string;
    name: string;
    status: AuditStatus;
    durationMs: number;
    detail: string;
}

interface FanAccount {
    token: string;
    userId: string;
    email: string;
    name: string;
}

interface BallPayload {
    seq: number;
    cycleNumber: number;
    innings: 1 | 2;
    overNumber: number;
    ballInOver: number;
    runsBatter: number;
    runsExtras: number;
    runsTotal: number;
    extraType: string | null;
    isLegal: boolean;
    isWicket: boolean;
    commentary: string | null;
}

interface BatterPayload {
    name: string;
    runs: number;
    balls: number;
}

interface InningsPayload {
    innings: 1 | 2;
    battingTeam: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    batters: BatterPayload[];
}

interface ScoreboardPayload {
    match: {
        id: string;
        status: string;
        cycleNumber: number;
        currentInnings: 1 | 2;
        lastSeq: number;
        oversLimit: number;
    };
    innings1: InningsPayload;
    innings2: InningsPayload | null;
    activeInnings: InningsPayload;
    currentOver: number;
    nextPredictableOver: { innings: 1 | 2; over: number } | null;
}

interface SimulatePayload {
    ball: BallPayload;
    scoreboard: ScoreboardPayload;
    overCompleted: boolean;
    inningsCompleted: boolean;
    matchCompleted: boolean;
}

interface LeaderboardEntry {
    rank: number;
    userId: string;
    name: string;
    points: number;
}

interface LeaderboardWsFrame {
    type: 'leaderboard';
    cycleNumber: number;
    innings: 1 | 2;
    overNumber: number;
    runsInOver: number;
    actualBucket: Bucket;
    scoredCount: number;
    leaderboard: LeaderboardEntry[];
}

interface InningsSummaryWsFrame {
    type: 'innings_summary';
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    summary: string;
    highlights: string[];
}

const results: AuditResult[] = [];

function assert(condition: unknown, message: string): asserts condition {
    if (!condition) {
        throw new Error(message);
    }
}

async function runCheck(
    id: string,
    name: string,
    fn: () => Promise<string>
): Promise<boolean> {
    const t0 = Date.now();
    process.stdout.write(`Running [${id}] ${name} ... `);
    try {
        const detail = await fn();
        const durationMs = Date.now() - t0;
        results.push({ id, name, status: 'PASS', durationMs, detail });
        console.log(`PASS (${durationMs}ms) — ${detail}`);
        return true;
    } catch (err) {
        const durationMs = Date.now() - t0;
        const detail = err instanceof Error ? err.message : String(err);
        results.push({ id, name, status: 'FAIL', durationMs, detail });
        console.log(`FAIL (${durationMs}ms)`);
        console.error(`   -> ${detail}`);
        return false;
    }
}

function skipCheck(id: string, name: string, reason: string): void {
    results.push({ id, name, status: 'SKIP', durationMs: 0, detail: reason });
    console.log(`Skipping [${id}] ${name} — ${reason}`);
}

async function signupFan(prefix: string): Promise<FanAccount> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const email = `${prefix.toLowerCase()}_${suffix}@audit.krikbuzz.live`;
    const name = `${prefix} ${suffix}`;
    const res = await fetch(`${BASE_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123', name }),
    });
    if (res.status !== 201) {
        throw new Error(`Signup failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
        token: string;
        user: { id: string; email: string; name: string; role: string };
    };
    return { token: data.token, userId: data.user.id, email: data.user.email, name: data.user.name };
}

async function login(email: string, password: string): Promise<{
    token: string;
    user: { id: string; role: string; name: string };
}> {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
    });
    if (res.status !== 200) {
        throw new Error(`Login failed for ${email} (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as {
        token: string;
        user: { id: string; role: string; name: string };
    };
}

async function getDemoScoreboard(): Promise<ScoreboardPayload> {
    const res = await fetch(`${BASE_URL}/api/matches/demo`);
    assert(res.status === 200, `GET /api/matches/demo failed (${res.status})`);
    return (await res.json()) as ScoreboardPayload;
}

async function simulateBall(
    adminToken: string,
    payload: Record<string, unknown> = {},
    baseUrl: string = BASE_URL
): Promise<SimulatePayload> {
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });
    if (res.status !== 201) {
        throw new Error(`POST /simulate failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as SimulatePayload;
}

function openWs(pathAndQuery: string, wsBase: string = WS_BASE): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}${pathAndQuery}`);
        const timer = setTimeout(() => {
            ws.terminate();
            reject(new Error(`WebSocket open timed out for ${wsBase}${pathAndQuery}`));
        }, 8000);
        ws.once('open', () => {
            clearTimeout(timer);
            resolve(ws);
        });
        ws.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}

function waitForWsMessage<T extends object = Record<string, unknown>>(
    ws: WebSocket,
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs = 6000,
    label = 'matching WS event'
): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off('message', onMsg);
            reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`));
        }, timeoutMs);

        const onMsg = (raw: WebSocket.RawData) => {
            try {
                const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
                if (predicate(msg)) {
                    clearTimeout(timer);
                    ws.off('message', onMsg);
                    resolve(msg as unknown as T);
                }
            } catch {
                // Ignore non-JSON frames
            }
        };

        ws.on('message', onMsg);
    });
}

function expectedPredictionPoints(predicted: Bucket, actual: Bucket): number {
    const index: Record<Bucket, number> = { '0-5': 0, '6-10': 1, '11+': 2 };
    const diff = Math.abs(index[predicted] - index[actual]);
    if (diff === 0) return 10;
    if (diff === 1) return 3;
    return 0;
}

function looksLikeRefusal(answer: string): boolean {
    const lower = answer.toLowerCase();
    return [
        'not available',
        'cannot answer',
        "can't answer",
        'do not have',
        "don't have",
        'no information',
        'not present',
        'not in the',
        'not included',
        'unable to answer',
        'only answer',
    ].some((phrase) => lower.includes(phrase));
}

async function main() {
    console.log('\n==============================================================');
    console.log('  KRIKBUZZ LIVE — UNIFIED CONTRACT AUDIT (M1-M7, G1, G2)');
    console.log(`  Target: ${BASE_URL}`);
    if (INSTANCE_B_URL) {
        console.log(`  Peer B: ${INSTANCE_B_URL}`);
    }
    console.log('==============================================================\n');

    let adminToken = '';
    let instanceIdA: string | null = null;

    // 1. Health Contract
    await runCheck('HEALTH', 'GET /api/health returns {"status":"ok"}', async () => {
        const res = await fetch(`${BASE_URL}/api/health`);
        assert(res.status === 200, `Expected 200, got ${res.status}`);
        instanceIdA = res.headers.get('x-instance-id');
        const body = (await res.json()) as Record<string, unknown>;
        assert(body.status === 'ok', `Unexpected body: ${JSON.stringify(body)}`);
        return `status=ok${instanceIdA ? `, instance=${instanceIdA}` : ''}`;
    });

    // 2. M7 Single-Origin Web Client & API 404 Boundary
    await runCheck('M7-WEB', 'Single-origin SPA serves UI and keeps /api/* JSON 404', async () => {
        const htmlRes = await fetch(`${BASE_URL}/`);
        assert(htmlRes.status === 200, `Expected 200 for /, got ${htmlRes.status}`);
        const contentType = htmlRes.headers.get('content-type') ?? '';
        assert(contentType.includes('text/html'), `Expected text/html for /, got "${contentType}"`);
        const html = await htmlRes.text();
        assert(
            html.includes('id="root"') && html.includes('Krikbuzz Live'),
            'Index HTML missing root mount or Krikbuzz Live title'
        );

        const api404 = await fetch(`${BASE_URL}/api/does-not-exist-contract-check`);
        assert(api404.status === 404, `Expected 404 for unknown /api route, got ${api404.status}`);
        const api404Type = api404.headers.get('content-type') ?? '';
        assert(
            api404Type.includes('application/json'),
            `Expected JSON 404 for unknown /api route, got "${api404Type}"`
        );
        return 'HTML shell 200 + strict JSON 404 on /api/*';
    });

    // 3. M1 Auth & Roles (signup, login, escalation block, admin-only /simulate)
    await runCheck('M1', 'Auth signup/login, role enforcement & admin-only /simulate', async () => {
        const suffix = crypto.randomUUID().slice(0, 8);
        const email = `m1_fan_${suffix}@audit.krikbuzz.live`;

        // Attempt role escalation on signup -> must remain 'fan'
        const signupRes = await fetch(`${BASE_URL}/api/auth/signup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email,
                password: 'password123',
                name: `Audit Fan ${suffix}`,
                role: 'admin',
            }),
        });
        assert(signupRes.status === 201, `Signup expected 201, got ${signupRes.status}`);
        const signupBody = (await signupRes.json()) as {
            token?: string;
            user?: { id?: string; role?: string; password_hash?: unknown };
        };
        assert(Boolean(signupBody.token), 'Signup response missing token');
        assert(signupBody.user?.role === 'fan', `Privilege escalation! Role was "${signupBody.user?.role}"`);
        assert(signupBody.user?.password_hash === undefined, 'password_hash leaked in response');

        // Fan login
        const fanLogin = await login(email, 'password123');
        assert(fanLogin.user.role === 'fan', 'Fan login returned wrong role');

        // Admin login
        const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
        assert(adminLogin.user.role === 'admin', 'Admin login did not return role=admin');
        adminToken = adminLogin.token;

        // /simulate RBAC: 401 unauth, 403 fan, 201 admin
        const unauthSim = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
            method: 'POST',
        });
        assert(unauthSim.status === 401, `Unauth /simulate expected 401, got ${unauthSim.status}`);

        const fanSim = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${fanLogin.token}` },
        });
        assert(fanSim.status === 403, `Fan /simulate expected 403, got ${fanSim.status}`);

        const adminSim = await simulateBall(adminToken, {});
        assert(adminSim.ball.seq >= 1, 'Admin /simulate did not return a valid ball seq');

        return `signup=201(fan), /simulate unauth=401, fan=403, admin=201(seq=${adminSim.ball.seq})`;
    });

    // 4. M2 Always-Live Demo Ticking (<= 3s), Exact Cricket Math & ?since=<seq>
    await runCheck('M2', 'Always-live demo (<=3s), legal overs math & /balls?since=', async () => {
        const matchesRes = await fetch(`${BASE_URL}/api/matches`);
        assert(matchesRes.status === 200, `GET /api/matches expected 200, got ${matchesRes.status}`);
        const matchesBody = (await matchesRes.json()) as {
            matches: Array<{ id: string }>;
        };
        assert(
            matchesBody.matches.some((m) => m.id === 'demo'),
            'GET /api/matches missing literal "demo" match'
        );

        // Observe automatic ticking with zero manual /simulate calls
        const snap1 = await getDemoScoreboard();
        await new Promise((r) => setTimeout(r, 3800));
        const snap2 = await getDemoScoreboard();
        assert(
            snap2.match.lastSeq > snap1.match.lastSeq,
            `Demo match did not auto-tick in 3.8s (seq stayed at ${snap1.match.lastSeq})`
        );

        // Verify wide extra is illegal and overs format strictly uses legal balls (never .6)
        const wideSim = await simulateBall(adminToken, {
            extraType: 'wide',
            runsExtras: 1,
        });
        assert(wideSim.ball.isLegal === false, 'Wide delivery must have isLegal=false');
        assert(wideSim.ball.extraType === 'wide', 'Wide delivery extraType mismatch');
        const legalBalls = wideSim.scoreboard.activeInnings.legalBalls;
        const expectedOvers = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
        assert(
            wideSim.scoreboard.activeInnings.overs === expectedOvers,
            `Overs mismatch: got ${wideSim.scoreboard.activeInnings.overs}, expected ${expectedOvers}`
        );

        // Verify GET /api/matches/demo/balls?since=<seq>
        const since = Math.max(0, wideSim.ball.seq - 2);
        const ballsRes = await fetch(`${BASE_URL}/api/matches/demo/balls?since=${since}`);
        assert(ballsRes.status === 200, `GET /balls expected 200, got ${ballsRes.status}`);
        const ballsBody = (await ballsRes.json()) as { balls: BallPayload[] };
        assert(Array.isArray(ballsBody.balls) && ballsBody.balls.length >= 2, 'Expected at least 2 balls');
        assert(ballsBody.balls[0].seq === since + 1, `Expected first seq=${since + 1}, got ${ballsBody.balls[0].seq}`);
        for (let i = 1; i < ballsBody.balls.length; i++) {
            assert(
                ballsBody.balls[i].seq === ballsBody.balls[i - 1].seq + 1,
                'GET /balls?since= returned non-contiguous seq order'
            );
        }

        return `auto-tick +${snap2.match.lastSeq - snap1.match.lastSeq} balls/3.8s, wide illegal OK, overs=${expectedOvers}`;
    });

    // 5. M3 Realtime WebSocket Fan-Out (<1s) & Reconnect Catch-Up (?since=<seq>)
    await runCheck('M3', 'WS fan-out (<1s) & reconnect ?since= catch-up with zero gaps/dupes', async () => {
        const liveWs = await openWs('/ws?matchId=demo');
        let lastSeenSeq = 0;
        let fanoutMs = 0;

        try {
            const t0 = Date.now();
            const [simRes, firstBall] = await Promise.all([
                simulateBall(adminToken, {}),
                waitForWsMessage<{ type: 'ball'; seq: number }>(
                    liveWs,
                    (m) => m.type === 'ball' && typeof m.seq === 'number',
                    4000,
                    'live ball'
                ),
            ]);
            lastSeenSeq = firstBall.seq;

            if (firstBall.seq < simRes.ball.seq) {
                const target = await waitForWsMessage<{ type: 'ball'; seq: number }>(
                    liveWs,
                    (m) => m.type === 'ball' && m.seq === simRes.ball.seq,
                    4000,
                    `ball seq=${simRes.ball.seq}`
                );
                lastSeenSeq = target.seq;
            }
            fanoutMs = Date.now() - t0;
            assert(fanoutMs < 1000, `WS fan-out latency ${fanoutMs}ms exceeded 1000ms limit`);
        } finally {
            liveWs.close();
        }

        // Bowl 3 deliveries while disconnected
        await simulateBall(adminToken, {});
        await simulateBall(adminToken, {});
        const thirdOffline = await simulateBall(adminToken, {});

        // Reconnect with ?since=lastSeenSeq and trigger a concurrent live delivery
        const receivedSeqs: number[] = [];
        const reconnectWs = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${lastSeenSeq}`);
        let liveTriggerSeq = 0;

        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
                reconnectWs.close();
                reject(new Error(`Catch-up timed out. Received: [${receivedSeqs.join(', ')}]`));
            }, 10_000);

            reconnectWs.on('error', (err) => {
                clearTimeout(timer);
                reject(err);
            });

            reconnectWs.on('open', () => {
                simulateBall(adminToken, {})
                    .then((res) => {
                        liveTriggerSeq = res.ball.seq;
                        if (receivedSeqs.includes(liveTriggerSeq)) {
                            clearTimeout(timer);
                            resolve();
                        }
                    })
                    .catch((err) => {
                        clearTimeout(timer);
                        reject(err);
                    });
            });

            reconnectWs.on('message', (raw) => {
                const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
                if (msg.type !== 'ball' || typeof msg.seq !== 'number') return;
                receivedSeqs.push(msg.seq);
                if (liveTriggerSeq > 0 && msg.seq >= liveTriggerSeq) {
                    clearTimeout(timer);
                    resolve();
                }
            });
        });

        reconnectWs.close();

        assert(receivedSeqs.length >= 4, `Expected >=4 caught-up+live balls, got ${receivedSeqs.length}`);
        assert(
            receivedSeqs[0] === lastSeenSeq + 1,
            `First caught-up seq was ${receivedSeqs[0]}, expected ${lastSeenSeq + 1}`
        );
        assert(
            receivedSeqs.includes(thirdOffline.ball.seq) && receivedSeqs.includes(liveTriggerSeq),
            'Missing expected offline or live seq during catch-up'
        );
        for (let i = 1; i < receivedSeqs.length; i++) {
            assert(
                receivedSeqs[i] === receivedSeqs[i - 1] + 1,
                `Out-of-order or duplicate seq in catch-up: [${receivedSeqs.join(', ')}]`
            );
        }

        return `fan-out=${fanoutMs}ms, caught up contiguous seqs ${receivedSeqs[0]}..${receivedSeqs[receivedSeqs.length - 1]}`;
    });

    // 6. M4 Over Predictions, Locking, Auto-Scoring (10/3/0) & Live Leaderboard
    await runCheck('M4', 'Predictions lock on over start, 1 per over & 10/3/0 auto-scoring', async () => {
        const [fanLow, fanMid, fanHigh, fanLate] = await Promise.all([
            signupFan('PredLow'),
            signupFan('PredMid'),
            signupFan('PredHigh'),
            signupFan('PredLate'),
        ]);

        let board = await getDemoScoreboard();

        // If demo is on the last over of innings 2 or completed, finish & start a fresh cycle
        if (!board.nextPredictableOver || board.match.status === 'completed') {
            for (let i = 0; i < 12; i++) {
                const b = await getDemoScoreboard();
                if (b.match.status === 'completed') break;
                await simulateBall(adminToken, { runs: 0, wicket: true, wicketType: 'bowled' });
            }
            await simulateBall(adminToken, {}); // Resets to cycle+1, Inn1 Ov1
            board = await getDemoScoreboard();
        }

        assert(board.nextPredictableOver !== null, 'No predictable over available after reset');
        const target = board.nextPredictableOver;
        const targetCycle = board.match.cycleNumber;

        const postPred = (token: string, innings: 1 | 2, over: number, bucket: Bucket) =>
            fetch(`${BASE_URL}/api/matches/demo/predictions`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ innings, over, bucket }),
            });

        // Already-started over must lock with 409
        if (board.currentOver >= 1) {
            const locked = await postPred(fanLow.token, board.match.currentInnings, board.currentOver, '6-10');
            assert(locked.status === 409, `Started over expected 409, got ${locked.status}`);
        }

        // Submit 0-5, 6-10, 11+ for the upcoming over
        const [rLow, rMid, rHigh] = await Promise.all([
            postPred(fanLow.token, target.innings, target.over, '0-5'),
            postPred(fanMid.token, target.innings, target.over, '6-10'),
            postPred(fanHigh.token, target.innings, target.over, '11+'),
        ]);
        assert(
            rLow.status === 201 && rMid.status === 201 && rHigh.status === 201,
            `Expected 201 for all 3 predictions on Inn${target.innings} Ov${target.over}, got ${rLow.status}/${rMid.status}/${rHigh.status}`
        );

        // Duplicate prediction for same fan & over must return 409
        const dup = await postPred(fanLow.token, target.innings, target.over, '11+');
        assert(dup.status === 409, `Duplicate prediction expected 409, got ${dup.status}`);

        // Listen on WS for the leaderboard scoring event
        const ws = await openWs('/ws?matchId=demo');
        let scoredEvent: LeaderboardWsFrame | null = null;
        const scoredPromise = waitForWsMessage<LeaderboardWsFrame>(
            ws,
            (m) =>
                m.type === 'leaderboard' &&
                m.cycleNumber === targetCycle &&
                m.innings === target.innings &&
                m.overNumber === target.over,
            15_000,
            `WS leaderboard for C${targetCycle} Inn${target.innings} Ov${target.over}`
        ).then((ev) => {
            scoredEvent = ev;
            return ev;
        });

        try {
            let verifiedMidOverLock = false;

            for (let step = 0; step < 20; step++) {
                if (scoredEvent) break;
                const sim = await simulateBall(adminToken, { runs: 1 });
                const b = sim.ball;

                const inOrPastTarget =
                    b.cycleNumber === targetCycle &&
                    (b.innings > target.innings ||
                        (b.innings === target.innings && b.overNumber >= target.over));

                if (inOrPastTarget && !verifiedMidOverLock) {
                    const lateRes = await postPred(fanLate.token, target.innings, target.over, '0-5');
                    assert(lateRes.status === 409, `Late prediction after ball 1 expected 409, got ${lateRes.status}`);
                    verifiedMidOverLock = true;
                }

                const completedTarget =
                    b.cycleNumber === targetCycle &&
                    b.innings === target.innings &&
                    b.overNumber === target.over &&
                    sim.overCompleted;

                const movedPast =
                    b.cycleNumber > targetCycle ||
                    b.innings > target.innings ||
                    (b.innings === target.innings && b.overNumber > target.over);

                if (completedTarget || movedPast) break;
            }

            const ev = await scoredPromise;
            const wsMap = new Map(ev.leaderboard.map((e) => [e.userId, e.points]));

            for (const [label, fan, bucket] of [
                ['Low', fanLow, '0-5'],
                ['Mid', fanMid, '6-10'],
                ['High', fanHigh, '11+'],
            ] as const) {
                const want = expectedPredictionPoints(bucket, ev.actualBucket);
                const got = wsMap.get(fan.userId);
                assert(
                    got === want,
                    `WS leaderboard mismatch for ${label} (${bucket} vs actual ${ev.actualBucket}): expected ${want}, got ${got}`
                );
            }

            // Also verify REST GET /api/matches/demo/leaderboard (if still in same cycle)
            const lbRes = await fetch(`${BASE_URL}/api/matches/demo/leaderboard`, {
                headers: { Authorization: `Bearer ${fanLow.token}` },
            });
            assert(lbRes.status === 200, `GET /leaderboard expected 200, got ${lbRes.status}`);
            const lbBody = (await lbRes.json()) as {
                cycleNumber: number;
                leaderboard: LeaderboardEntry[];
                myPredictions: Array<{ innings: number; over: number; pointsAwarded: number | null }>;
            };

            if (lbBody.cycleNumber === targetCycle) {
                const myPred = lbBody.myPredictions.find(
                    (p) => p.innings === target.innings && p.over === target.over
                );
                assert(
                    myPred && myPred.pointsAwarded === expectedPredictionPoints('0-5', ev.actualBucket),
                    'REST myPredictions missing expected scored record'
                );
            }

            return `Inn${target.innings} Ov${target.over} (${ev.runsInOver} runs -> ${ev.actualBucket}): Low=${wsMap.get(fanLow.userId)}, Mid=${wsMap.get(fanMid.userId)}, High=${wsMap.get(fanHigh.userId)} pts`;
        } finally {
            ws.close();
        }
    });

    // 7. M5 Fan Chat: Realtime WS, Rate Limit (5/10s -> 429) & Synchronous AI Moderation (422)
    await runCheck('M5', 'Realtime chat, 5-per-10s rate limit (429) & AI moderation (422)', async () => {
        const [modFan, rlFan] = await Promise.all([
            signupFan('ChatMod'),
            signupFan('ChatRL'),
        ]);
        const tag = crypto.randomUUID().slice(0, 6);
        const ws = await openWs('/ws?matchId=demo');
        const seenTexts: string[] = [];

        ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString()) as { type?: string; message?: { text?: string } };
            if (msg.type === 'chat' && msg.message?.text) {
                seenTexts.push(msg.message.text);
            }
        });

        const postChat = (token: string, text: string) =>
            fetch(`${BASE_URL}/api/matches/demo/chat`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ text }),
            });

        try {
            // Clean message -> 201 + WS broadcast < 1s
            const cleanText = `Brilliant batting under pressure! [${tag}-ok]`;
            const wsChatPromise = waitForWsMessage(
                ws,
                (m) => m.type === 'chat' && (m.message as { text?: string })?.text === cleanText,
                3000,
                'WS clean chat'
            );
            const t0 = Date.now();
            const cleanRes = await postChat(modFan.token, cleanText);
            assert(cleanRes.status === 201, `Clean chat expected 201, got ${cleanRes.status}`);
            await wsChatPromise;
            const chatWsMs = Date.now() - t0;
            assert(chatWsMs < 1000, `Chat WS broadcast took ${chatWsMs}ms (must be < 1000ms)`);

            // Abusive message -> 422 and zero leakage
            const abuseText = `Shut up you useless idiot, go die [${tag}-abuse]`;
            const abuseRes = await postChat(modFan.token, abuseText);
            assert(abuseRes.status === 422, `Abusive chat expected 422, got ${abuseRes.status}`);

            // Subtle LLM-level hate/harassment -> 422
            const subtleAbuseText = `People like you are disgusting parasites and do not belong here [${tag}-llm]`;
            const subtleRes = await postChat(modFan.token, subtleAbuseText);
            assert(subtleRes.status === 422, `Subtle harassment expected 422, got ${subtleRes.status}`);

            // Concurrent burst of 6 clean messages from rlFan -> strictly five 201s + one 429
            const burst = await Promise.all(
                [1, 2, 3, 4, 5, 6].map((n) =>
                    postChat(rlFan.token, `Come on team! [${tag}-burst-${n}]`)
                )
            );
            const okCount = burst.filter((r) => r.status === 201).length;
            const limited = burst.filter((r) => r.status === 429);
            assert(
                okCount === 5 && limited.length === 1,
                `Rate limit burst expected 5x201 + 1x429, got [${burst.map((r) => r.status).join(', ')}]`
            );
            assert(
                Boolean(limited[0].headers.get('retry-after')),
                '429 response missing Retry-After header'
            );

            // Confirm zero blocked messages in DB or WS
            await new Promise((r) => setTimeout(r, 300));
            const histRes = await fetch(`${BASE_URL}/api/matches/demo/chat?limit=40`);
            const histBody = (await histRes.json()) as { messages: Array<{ text: string }> };
            const leakedDb = histBody.messages.some(
                (m) => m.text.includes(`[${tag}-abuse]`) || m.text.includes(`[${tag}-llm]`)
            );
            const leakedWs = seenTexts.some(
                (t) => t.includes(`[${tag}-abuse]`) || t.includes(`[${tag}-llm]`)
            );
            assert(!leakedDb && !leakedWs, `Moderated message leaked (db=${leakedDb}, ws=${leakedWs})`);

            return `chat WS=${chatWsMs}ms, abuse=422 (zero leak), burst=5x201+1x429`;
        } finally {
            ws.close();
        }
    });

    // 8. M6a Non-Blocking AI Ball Commentary
    await runCheck('M6a', 'Non-blocking AI commentary (ball <1s, async WS & DB persist)', async () => {
        const ws = await openWs('/ws?matchId=demo');
        const ballArrival = new Map<number, number>();
        const commArrival = new Map<number, string>();

        ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString()) as {
                type?: string;
                seq?: number;
                commentary?: string;
            };
            if (msg.type === 'ball' && typeof msg.seq === 'number') {
                ballArrival.set(msg.seq, Date.now());
            } else if (
                msg.type === 'commentary' &&
                typeof msg.seq === 'number' &&
                typeof msg.commentary === 'string'
            ) {
                commArrival.set(msg.seq, msg.commentary);
            }
        });

        try {
            const t0 = Date.now();
            const sim = await simulateBall(adminToken, {
                runs: 6,
                striker: 'Suryakumar Yadav',
                nonStriker: 'Hardik Pandya',
                bowler: 'Mitchell Starc',
            });
            const seq = sim.ball.seq;

            if (!ballArrival.has(seq)) {
                await waitForWsMessage(ws, (m) => m.type === 'ball' && m.seq === seq, 2500, `ball seq=${seq}`);
            }
            const ballMs = (ballArrival.get(seq) ?? Date.now()) - t0;
            assert(ballMs < 1000, `Ball delivery blocked by commentary (${ballMs}ms)`);

            let commentary = commArrival.get(seq);
            if (!commentary) {
                const frame = await waitForWsMessage<{ type: 'commentary'; seq: number; commentary: string }>(
                    ws,
                    (m) => m.type === 'commentary' && m.seq === seq,
                    7000,
                    `commentary seq=${seq}`
                );
                commentary = frame.commentary;
            }

            assert(
                commentary.length >= 10 && !commentary.includes('\n'),
                `Invalid single-line commentary: "${commentary}"`
            );

            // Verify DB persistence
            const ballsRes = await fetch(`${BASE_URL}/api/matches/demo/balls?since=${Math.max(0, seq - 1)}`);
            const ballsBody = (await ballsRes.json()) as { balls: BallPayload[] };
            const persisted = ballsBody.balls.find((b) => b.seq === seq);
            assert(persisted?.commentary === commentary, 'Commentary not persisted to DB');

            return `ball=${ballMs}ms, commentary="${commentary.slice(0, 60)}${commentary.length > 60 ? '...' : ''}"`;
        } finally {
            ws.close();
        }
    });

    // 9. M6b SQL-Grounded "Ask the Match" & Strict Refusal (Authenticated)
    await runCheck('M6b', 'Auth-gated SQL-grounded Ask the Match & out-of-scope refusal', async () => {
        const askFan = await signupFan('AskFan');

        // Unauthenticated requests must be rejected with 401
        const unauthRes = await fetch(`${BASE_URL}/api/matches/demo/ask`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question: 'Who is the top scorer?' }),
        });
        assert(unauthRes.status === 401, `Unauth POST /ask expected 401, got ${unauthRes.status}`);

        let boardBefore = await getDemoScoreboard();
        const allBattersBefore = [
            ...boardBefore.innings1.batters,
            ...(boardBefore.innings2?.batters ?? []),
        ].sort((a, b) => b.runs - a.runs);

        if (allBattersBefore.length === 0 || allBattersBefore[0].runs === 0) {
            await simulateBall(adminToken, { runs: 6 });
            boardBefore = await getDemoScoreboard();
        }

        const ask = (question: string) =>
            fetch(`${BASE_URL}/api/matches/demo/ask`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${askFan.token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ question }),
            });

        // Grounded top scorer query
        const topRes = await ask('Who is the top scorer in this match and how many runs have they scored?');
        assert(topRes.status === 200, `POST /ask expected 200, got ${topRes.status}`);
        const topBody = (await topRes.json()) as { answer: string };
        const boardAfter = await getDemoScoreboard();

        const candidateBatters = [
            ...boardBefore.innings1.batters,
            ...(boardBefore.innings2?.batters ?? []),
            ...boardAfter.innings1.batters,
            ...(boardAfter.innings2?.batters ?? []),
        ]
            .sort((a, b) => b.runs - a.runs)
            .slice(0, 4);

        const lowerAns = topBody.answer.toLowerCase();
        const matchedLeader = candidateBatters.some((b) => {
            const tokens = b.name
                .toLowerCase()
                .split(/\s+/)
                .filter((t) => t.length >= 3);
            const lastToken = tokens[tokens.length - 1] ?? b.name.toLowerCase();
            return lowerAns.includes(lastToken) && lowerAns.includes(String(b.runs));
        });
        assert(
            matchedLeader,
            `Top scorer answer not grounded! Candidates=${JSON.stringify(candidateBatters.slice(0, 2))}, answer="${topBody.answer}"`
        );

        // Out-of-scope refusal
        const refuseRes = await ask('What is the current temperature in Celsius at the stadium?');
        assert(refuseRes.status === 200, `Refusal /ask expected 200, got ${refuseRes.status}`);
        const refuseBody = (await refuseRes.json()) as { answer: string };
        assert(
            looksLikeRefusal(refuseBody.answer),
            `Expected refusal for weather question, got: "${refuseBody.answer}"`
        );

        return `grounded top-scorer verified + weather query refused cleanly`;
    });

    // 10. G2 AI Innings Summary (3 Highlights, WS + DB)
    await runCheck('G2', 'AI innings summary with 3 highlights on innings completion', async () => {
        const ws = await openWs('/ws?matchId=demo');
        let summaryEvent: InningsSummaryWsFrame | null = null;

        const summaryPromise = waitForWsMessage<InningsSummaryWsFrame>(
            ws,
            (m) => m.type === 'innings_summary',
            15_000,
            'WS innings_summary'
        ).then((ev) => {
            summaryEvent = ev;
            return ev;
        });

        try {
            for (let i = 0; i < 11; i++) {
                if (summaryEvent) break;
                const sim = await simulateBall(adminToken, {
                    runs: 0,
                    wicket: true,
                    wicketType: 'bowled',
                });
                if (sim.inningsCompleted) break;
            }

            const ev = await summaryPromise;
            assert(
                Boolean(ev.summary) && Array.isArray(ev.highlights) && ev.highlights.length === 3,
                `Invalid innings summary payload: ${JSON.stringify(ev)}`
            );

            const dbRes = await fetch(
                `${BASE_URL}/api/matches/demo/summaries?cycle=${ev.cycleNumber}`
            );
            assert(dbRes.status === 200, `GET /summaries expected 200, got ${dbRes.status}`);
            const dbBody = (await dbRes.json()) as {
                summaries: Array<{ innings: number; highlights: string[] }>;
            };
            const persisted = dbBody.summaries.find((s) => s.innings === ev.innings);
            assert(
                persisted && persisted.highlights.length === 3,
                `Innings summary not persisted for C${ev.cycleNumber} Inn${ev.innings}`
            );

            return `C${ev.cycleNumber} Inn${ev.innings} saved & broadcast with 3 highlights`;
        } finally {
            ws.close();
        }
    });

    // 11. G1 Optional 2-Instance Redis Pub/Sub Check (when INSTANCE_B_URL is set)
    if (INSTANCE_B_URL) {
        await runCheck('G1', 'Cross-instance Redis Pub/Sub fan-out (Instance B -> Instance A)', async () => {
            const healthB = await fetch(`${INSTANCE_B_URL}/api/health`);
            assert(healthB.status === 200, `Instance B health failed (${healthB.status})`);
            const instanceIdB = healthB.headers.get('x-instance-id');
            assert(
                instanceIdA && instanceIdB && instanceIdA !== instanceIdB,
                `Expected distinct X-Instance-Id headers, got A="${instanceIdA}", B="${instanceIdB}"`
            );

            const wsA = await openWs('/ws?matchId=demo', WS_BASE);
            try {
                const t0 = Date.now();
                const simB = await simulateBall(adminToken, {}, INSTANCE_B_URL);
                await waitForWsMessage(
                    wsA,
                    (m) => m.type === 'ball' && m.seq === simB.ball.seq,
                    3000,
                    `cross-instance seq=${simB.ball.seq}`
                );
                const ms = Date.now() - t0;
                assert(ms < 1000, `Cross-instance fan-out took ${ms}ms (must be < 1000ms)`);
                return `${instanceIdB} -> ${instanceIdA} seq=${simB.ball.seq} in ${ms}ms`;
            } finally {
                wsA.close();
            }
        });
    } else {
        skipCheck(
            'G1',
            'Cross-instance Redis Pub/Sub fan-out',
            'Single URL mode (set INSTANCE_B_URL=http://localhost:4002 with docker compose --profile scale to verify 2 instances)'
        );
    }

    // Final Scorecard
    console.log('\n==============================================================');
    console.log('  AUDIT SUMMARY');
    console.log('==============================================================');
    for (const r of results) {
        const tag = r.status.padEnd(4);
        const id = r.id.padEnd(6);
        const time = r.status === 'SKIP' ? '   -   ' : `${String(r.durationMs).padStart(5)}ms`;
        console.log(`  [${tag}] ${id} ${time} | ${r.name}`);
    }

    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    const skipped = results.filter((r) => r.status === 'SKIP').length;

    console.log('--------------------------------------------------------------');
    console.log(`  Passed: ${passed} | Failed: ${failed} | Skipped: ${skipped}`);
    console.log('==============================================================\n');

    if (failed > 0) {
        process.exit(1);
    }
}

main().catch((err) => {
    console.error('Fatal audit runner error:', err);
    process.exit(1);
});