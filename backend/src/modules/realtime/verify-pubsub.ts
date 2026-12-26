import 'dotenv/config';
import WebSocket from 'ws';

const INSTANCE_A = (process.env.INSTANCE_A_URL ?? 'http://localhost:4001').replace(/\/$/, '');
const INSTANCE_B = (process.env.INSTANCE_B_URL ?? 'http://localhost:4002').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'OkPassword@123';

interface BallFrame {
    type: 'ball';
    seq: number;
    matchId: string;
}

async function checkHealthAndInstanceId(baseUrl: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/health`);
    if (!res.ok) {
        throw new Error(`Health check failed for ${baseUrl} (${res.status})`);
    }
    const body = (await res.json()) as { status?: string };
    if (body.status !== 'ok') {
        throw new Error(`Unexpected health body from ${baseUrl}: ${JSON.stringify(body)}`);
    }
    const id = res.headers.get('x-instance-id');
    if (!id) {
        throw new Error(`Missing X-Instance-Id header from ${baseUrl}`);
    }
    return id;
}

async function loginAdmin(baseUrl: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    if (!res.ok) {
        throw new Error(`Admin login failed on ${baseUrl} (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { token: string };
    return data.token;
}

async function simulateOne(baseUrl: string, token: string): Promise<number> {
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: '{}',
    });
    if (!res.ok) {
        throw new Error(`Simulate failed on ${baseUrl} (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { ball: { seq: number } };
    return data.ball.seq;
}

function openSocket(baseUrl: string): Promise<WebSocket> {
    const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/ws?matchId=demo`;
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    });
}

function waitForSeq(ws: WebSocket, targetSeq: number, timeoutMs = 4000): Promise<number> {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off('message', onMsg);
            reject(new Error(`Timed out waiting for seq=${targetSeq} after ${timeoutMs}ms`));
        }, timeoutMs);

        const onMsg = (raw: WebSocket.RawData) => {
            const msg = JSON.parse(raw.toString()) as Partial<BallFrame>;
            if (msg.type === 'ball' && msg.seq === targetSeq) {
                clearTimeout(timer);
                ws.off('message', onMsg);
                resolve(Date.now() - start);
            }
        };

        ws.on('message', onMsg);
    });
}

async function main() {
    // 1. Verify two distinct healthy instances
    const [idA, idB] = await Promise.all([
        checkHealthAndInstanceId(INSTANCE_A),
        checkHealthAndInstanceId(INSTANCE_B),
    ]);
    if (idA === idB) {
        throw new Error(`Expected two distinct instances, but both reported "${idA}"`);
    }
    console.log(`1/4 Distinct instances verified: A="${idA}" (${INSTANCE_A}), B="${idB}" (${INSTANCE_B})`);

    const adminToken = await loginAdmin(INSTANCE_A);
    const [wsA, wsB] = await Promise.all([
        openSocket(INSTANCE_A),
        openSocket(INSTANCE_B),
    ]);

    try {
        // 2. Trigger on B -> verify fan-out arrives on A in < 1000ms
        const t0 = Date.now();
        const seqFromB = await simulateOne(INSTANCE_B, adminToken);
        const waitA = await waitForSeq(wsA, seqFromB);
        const totalBtoA = Date.now() - t0;
        if (totalBtoA >= 1000) {
            throw new Error(`Cross-instance B->A took ${totalBtoA}ms (must be < 1000ms)`);
        }
        console.log(
            `2/4 Cross-instance B -> A PASSED (seq=${seqFromB} reached A in ${totalBtoA}ms, post-HTTP wait=${waitA}ms)`
        );

        // 3. Trigger on A -> verify fan-out arrives on B in < 1000ms
        const t1 = Date.now();
        const seqFromA = await simulateOne(INSTANCE_A, adminToken);
        const waitB = await waitForSeq(wsB, seqFromA);
        const totalAtoB = Date.now() - t1;
        if (totalAtoB >= 1000) {
            throw new Error(`Cross-instance A->B took ${totalAtoB}ms (must be < 1000ms)`);
        }
        console.log(
            `3/4 Cross-instance A -> B PASSED (seq=${seqFromA} reached B in ${totalAtoB}ms, post-HTTP wait=${waitB}ms)`
        );

        // 4. Observe automatic simulator ticks for 7s to confirm Redis lease prevents double-ticking
        const observedSeqs: number[] = [];
        const onTick = (raw: WebSocket.RawData) => {
            const msg = JSON.parse(raw.toString()) as Partial<BallFrame>;
            if (msg.type === 'ball' && typeof msg.seq === 'number') {
                observedSeqs.push(msg.seq);
            }
        };
        wsA.on('message', onTick);
        await new Promise((resolve) => setTimeout(resolve, 7000));
        wsA.off('message', onTick);

        if (observedSeqs.length < 2 || observedSeqs.length > 4) {
            throw new Error(
                `Expected 2-4 ticks over 7s (interval=2800ms), got ${observedSeqs.length}: [${observedSeqs.join(', ')}]`
            );
        }
        for (let i = 1; i < observedSeqs.length; i++) {
            if (observedSeqs[i] !== observedSeqs[i - 1] + 1) {
                throw new Error(`Non-contiguous ticks detected: [${observedSeqs.join(', ')}]`);
            }
        }
        console.log(
            `4/4 Multi-instance simulator lease lock PASSED (${observedSeqs.length} contiguous ticks in 7s: ${observedSeqs.join(', ')})`
        );
    } finally {
        wsA.close();
        wsB.close();
    }
}

main().catch((err) => {
    console.error('Step 3.2 Pub/Sub verification FAILED:', err);
    process.exit(1);
});