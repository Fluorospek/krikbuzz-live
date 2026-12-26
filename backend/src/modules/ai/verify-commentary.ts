import 'dotenv/config';
import WebSocket from 'ws';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_BASE = BASE_URL.replace(/^http/, 'ws');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'ChangeMeAdmin123!';

interface BallWsFrame {
    type: 'ball';
    matchId: string;
    seq: number;
}

interface CommentaryWsFrame {
    type: 'commentary';
    matchId: string;
    seq: number;
    commentary: string;
}

async function loginAdmin(): Promise<string> {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    if (!res.ok) throw new Error(`Admin login failed (${res.status}): ${await res.text()}`);
    return ((await res.json()) as { token: string }).token;
}

async function simulateCustom(
    token: string,
    payload: Record<string, unknown>
): Promise<{ seq: number; httpMs: number }> {
    const t0 = Date.now();
    const res = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });
    const httpMs = Date.now() - t0;
    if (!res.ok) throw new Error(`Simulate failed (${res.status}): ${await res.text()}`);
    const data = (await res.json()) as { ball: { seq: number } };
    return { seq: data.ball.seq, httpMs };
}

function openSocket(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    });
}

function waitForEvent<T extends { type: string; seq: number }>(
    ws: WebSocket,
    type: T['type'],
    targetSeq: number,
    timeoutMs = 6000
): Promise<{ frame: T; receivedAt: number }> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off('message', onMsg);
            reject(new Error(`Timed out waiting for WS "${type}" event for seq=${targetSeq}`));
        }, timeoutMs);

        const onMsg = (raw: WebSocket.RawData) => {
            const parsed = JSON.parse(raw.toString()) as Partial<T>;
            if (parsed.type === type && parsed.seq === targetSeq) {
                clearTimeout(timer);
                ws.off('message', onMsg);
                resolve({ frame: parsed as T, receivedAt: Date.now() });
            }
        };

        ws.on('message', onMsg);
    });
}

async function main() {
    console.log(`Testing M6a Non-Blocking AI Ball Commentary at ${BASE_URL} ...`);

    const adminToken = await loginAdmin();
    const ws = await openSocket();

    // Buffer incoming frames by seq in case commentary arrives faster than expected
    const ballFrames = new Map<number, { frame: BallWsFrame; receivedAt: number }>();
    const commentaryFrames = new Map<number, { frame: CommentaryWsFrame; receivedAt: number }>();

    ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as Partial<BallWsFrame> | Partial<CommentaryWsFrame>;
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
            ballFrames.set(msg.seq, { frame: msg as BallWsFrame, receivedAt: Date.now() });
        } else if (msg.type === 'commentary' && typeof msg.seq === 'number') {
            commentaryFrames.set(msg.seq, {
                frame: msg as CommentaryWsFrame,
                receivedAt: Date.now(),
            });
        }
    });

    try {
        // 1. Trigger a six and verify live feed is NOT blocked
        const t0 = Date.now();
        const { seq: sixSeq, httpMs } = await simulateCustom(adminToken, {
            runs: 6,
            striker: 'Suryakumar Yadav',
            nonStriker: 'Hardik Pandya',
            bowler: 'Shaheen Afridi',
        });

        const ballEntry =
            ballFrames.get(sixSeq) ?? (await waitForEvent<BallWsFrame>(ws, 'ball', sixSeq, 2000));
        const ballLatencyMs = ballEntry.receivedAt - t0;

        if (httpMs >= 1000 || ballLatencyMs >= 1000) {
            throw new Error(
                `Live feed appears blocked by commentary! http=${httpMs}ms, wsBall=${ballLatencyMs}ms`
            );
        }
        console.log(
            `1/4 Non-blocking live delivery PASSED (seq=${sixSeq}, http=${httpMs}ms, wsBall=${ballLatencyMs}ms)`
        );

        // 2. Await async commentary WS event for that exact seq
        const commEntry =
            commentaryFrames.get(sixSeq) ??
            (await waitForEvent<CommentaryWsFrame>(ws, 'commentary', sixSeq, 7000));
        const commText = commEntry.frame.commentary;
        const commDelayMs = commEntry.receivedAt - ballEntry.receivedAt;

        if (!commText || commText.includes('\n') || commText.length < 15) {
            throw new Error(`Invalid single-line commentary: "${commText}"`);
        }
        console.log(
            `2/4 Async WS commentary PASSED (+${commDelayMs}ms after ball): "${commText}"`
        );

        // 3. Verify persistence in PostgreSQL via GET /api/matches/demo/balls?since=
        const ballsRes = await fetch(
            `${BASE_URL}/api/matches/demo/balls?since=${Math.max(0, sixSeq - 1)}`
        );
        if (!ballsRes.ok) throw new Error(`GET balls failed: ${ballsRes.status}`);
        const ballsData = (await ballsRes.json()) as {
            balls: Array<{ seq: number; commentary: string | null }>;
        };
        const persisted = ballsData.balls.find((b) => b.seq === sixSeq);
        if (!persisted || persisted.commentary !== commText) {
            throw new Error(
                `Persisted commentary mismatch for seq=${sixSeq}: db="${persisted?.commentary}" vs ws="${commText}"`
            );
        }
        console.log('3/4 PostgreSQL commentary persistence PASSED');

        // 4. Trigger a wicket delivery and verify grounded player/dismissal commentary
        const { seq: wicketSeq } = await simulateCustom(adminToken, {
            runs: 0,
            wicket: true,
            wicketType: 'bowled',
            striker: 'Virat Kohli',
            nonStriker: 'KL Rahul',
            bowler: 'Mitchell Starc',
            dismissedBatter: 'Virat Kohli',
        });

        const wicketComm =
            commentaryFrames.get(wicketSeq) ??
            (await waitForEvent<CommentaryWsFrame>(ws, 'commentary', wicketSeq, 7000));
        const wicketText = wicketComm.frame.commentary;
        const lower = wicketText.toLowerCase();

        if (
            wicketText.includes('\n') ||
            !(lower.includes('kohli') || lower.includes('starc')) ||
            !(lower.includes('bowl') || lower.includes('wicket') || lower.includes('out') || lower.includes('timber') || lower.includes('stump'))
        ) {
            throw new Error(`Wicket commentary did not reflect ball facts: "${wicketText}"`);
        }

        console.log(`4/4 Grounded wicket commentary PASSED: "${wicketText}"`);
    } finally {
        ws.close();
    }
}

main().catch((err) => {
    console.error('commentary verification FAILED:', err);
    process.exit(1);
});