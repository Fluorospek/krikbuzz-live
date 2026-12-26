import 'dotenv/config';
import WebSocket from 'ws';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_BASE = BASE_URL.replace(/^http/, 'ws');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'OkPassword@123';

interface BallFrame {
    type: 'ball';
    seq: number;
    matchId: string;
}

async function loginAdmin(): Promise<string> {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    if (!res.ok) {
        throw new Error(`Admin login failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { token: string };
    return data.token;
}

async function simulateOne(token: string): Promise<number> {
    const res = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: '{}',
    });
    if (!res.ok) {
        throw new Error(`Simulate failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { ball: { seq: number } };
    return data.ball.seq;
}

function expectRejectedUpgrade(pathAndQuery: string, expectedStatus: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}${pathAndQuery}`);
        let settled = false;

        ws.on('unexpected-response', (_req, res) => {
            settled = true;
            if (res.statusCode === expectedStatus) {
                resolve();
            } else {
                reject(
                    new Error(
                        `Expected HTTP ${expectedStatus} for ${pathAndQuery}, got ${res.statusCode}`
                    )
                );
            }
        });

        ws.on('open', () => {
            if (!settled) {
                ws.close();
                reject(new Error(`Expected rejection for ${pathAndQuery}, but socket opened`));
            }
        });

        ws.on('error', (err) => {
            if (!settled) {
                reject(err);
            }
        });
    });
}

function openSocket(pathAndQuery: string): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}${pathAndQuery}`);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    });
}

function waitForBall(
    ws: WebSocket,
    predicate: (frame: BallFrame) => boolean,
    timeoutMs = 5000
): Promise<BallFrame> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off('message', onMsg);
            reject(new Error(`Timed out after ${timeoutMs}ms waiting for matching ball`));
        }, timeoutMs);

        const onMsg = (raw: WebSocket.RawData) => {
            const parsed = JSON.parse(raw.toString()) as { type?: string; seq?: number; matchId?: string };
            if (parsed.type === 'ball' && typeof parsed.seq === 'number') {
                const frame = parsed as BallFrame;
                if (predicate(frame)) {
                    clearTimeout(timer);
                    ws.off('message', onMsg);
                    resolve(frame);
                }
            }
        };

        ws.on('message', onMsg);
    });
}

async function main() {
    console.log(`Testing WebSocket hub at ${WS_BASE}/ws ...`);

    // 1. Upgrade validation checks
    await expectRejectedUpgrade('/ws', 400);
    await expectRejectedUpgrade('/ws?matchId=demo&since=-5', 400);
    await expectRejectedUpgrade('/ws?matchId=nonexistent-match', 404);
    console.log('1/3 Upgrade validation checks (400 / 404) PASSED');

    const adminToken = await loginAdmin();

    // 2. Live fan-out latency check (< 1000ms)
    const liveWs = await openSocket('/ws?matchId=demo');
    const t0 = Date.now();
    const simSeqPromise = simulateOne(adminToken);

    const [targetSeq, receivedFrame] = await Promise.all([
        simSeqPromise,
        waitForBall(liveWs, () => true),
    ]);

    let lastSeenSeq = receivedFrame.seq;
    if (receivedFrame.seq < targetSeq) {
        // A simulator tick arrived first; wait for our triggered ball specifically
        const targetFrame = await waitForBall(liveWs, (f) => f.seq === targetSeq);
        lastSeenSeq = targetFrame.seq;
    }

    const latencyMs = Date.now() - t0;
    if (latencyMs >= 1000) {
        throw new Error(`Live fan-out took ${latencyMs}ms (must be under 1000ms)`);
    }
    console.log(
        `2/3 Live fan-out PASSED (seq=${lastSeenSeq} received in ${latencyMs}ms)`
    );

    // 3. Disconnect, bowl 3 balls offline, reconnect with ?since=lastSeenSeq + concurrent live ball
    liveWs.close();

    await simulateOne(adminToken);
    await simulateOne(adminToken);
    const thirdOfflineSeq = await simulateOne(adminToken);

    const receivedSeqs: number[] = [];
    const reconnectWs = new WebSocket(
        `${WS_BASE}/ws?matchId=demo&since=${lastSeenSeq}`
    );

    let liveTriggerSeq = 0;

    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
            reconnectWs.close();
            reject(
                new Error(
                    `Catch-up timed out. Received seqs so far: [${receivedSeqs.join(', ')}]`
                )
            );
        }, 8000);

        reconnectWs.on('error', (err) => {
            clearTimeout(timeout);
            reject(err);
        });

        reconnectWs.on('open', () => {
            // Trigger a live ball immediately on open to stress-test buffering + live handoff
            simulateOne(adminToken)
                .then((seq) => {
                    liveTriggerSeq = seq;
                    if (receivedSeqs.includes(liveTriggerSeq)) {
                        clearTimeout(timeout);
                        resolve();
                    }
                })
                .catch((err) => {
                    clearTimeout(timeout);
                    reject(err);
                });
        });

        reconnectWs.on('message', (raw) => {
            const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
            if (msg.type !== 'ball' || typeof msg.seq !== 'number') return;

            receivedSeqs.push(msg.seq);
            if (liveTriggerSeq > 0 && msg.seq >= liveTriggerSeq) {
                clearTimeout(timeout);
                resolve();
            }
        });
    });

    reconnectWs.close();

    // Verify strict contiguous ascending sequence starting at lastSeenSeq + 1
    if (receivedSeqs.length < 4) {
        throw new Error(
            `Expected at least 4 caught-up + live balls, got ${receivedSeqs.length}`
        );
    }
    if (receivedSeqs[0] !== lastSeenSeq + 1) {
        throw new Error(
            `First caught-up ball was seq=${receivedSeqs[0]}, expected ${lastSeenSeq + 1}`
        );
    }
    if (!receivedSeqs.includes(thirdOfflineSeq) || !receivedSeqs.includes(liveTriggerSeq)) {
        throw new Error(
            `Missing expected seqs (${thirdOfflineSeq}, ${liveTriggerSeq}) in [${receivedSeqs.join(', ')}]`
        );
    }

    for (let i = 1; i < receivedSeqs.length; i++) {
        if (receivedSeqs[i] !== receivedSeqs[i - 1] + 1) {
            throw new Error(
                `Out-of-order or duplicate seq detected: [${receivedSeqs.join(', ')}]`
            );
        }
    }

    console.log(
        `3/3 Reconnect catch-up + live handoff PASSED (contiguous seqs: ${receivedSeqs[0]}..${receivedSeqs[receivedSeqs.length - 1]}, count=${receivedSeqs.length}, zero gaps/duplicates)`
    );
}

main().catch((err) => {
    console.error('Step 3.1 verification FAILED:', err);
    process.exit(1);
});