import 'dotenv/config';
import crypto from 'crypto';
import WebSocket from 'ws';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_BASE = BASE_URL.replace(/^http/, 'ws');

interface ChatWsFrame {
    type: 'chat';
    matchId: string;
    message: {
        id: string;
        userId: string;
        userName: string;
        text: string;
        createdAt: string;
    };
}

async function signupFan(label: string): Promise<{ token: string; userId: string; name: string }> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const name = `ChatFan ${label} ${suffix}`;
    const res = await fetch(`${BASE_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: `chat_${label.toLowerCase()}_${suffix}@test.com`,
            password: 'password123',
            name,
        }),
    });
    if (!res.ok) throw new Error(`Signup failed (${res.status}): ${await res.text()}`);
    const data = (await res.json()) as { token: string; user: { id: string; name: string } };
    return { token: data.token, userId: data.user.id, name: data.user.name };
}

async function postChat(matchId: string, token: string | null, text: string): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    return fetch(`${BASE_URL}/api/matches/${matchId}/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text }),
    });
}

function openSocket(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    });
}

function waitForChatMessage(
    ws: WebSocket,
    expectedText: string,
    timeoutMs = 3000
): Promise<ChatWsFrame> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off('message', onMsg);
            reject(new Error(`Timed out waiting for WS chat message "${expectedText}"`));
        }, timeoutMs);

        const onMsg = (raw: WebSocket.RawData) => {
            const msg = JSON.parse(raw.toString()) as Partial<ChatWsFrame>;
            if (msg.type === 'chat' && msg.message?.text === expectedText) {
                clearTimeout(timer);
                ws.off('message', onMsg);
                resolve(msg as ChatWsFrame);
            }
        };

        ws.on('message', onMsg);
    });
}

async function main() {
    console.log(`Testing M5 (Part 1) Fan Chat & Rate Limiter at ${BASE_URL} ...`);

    const [fan1, fan2] = await Promise.all([signupFan('One'), signupFan('Two')]);

    // 1. Auth (401), empty text (400), unknown match (404)
    const unauthRes = await postChat('demo', null, 'Hello');
    const emptyRes = await postChat('demo', fan1.token, '   ');
    const missingMatchRes = await postChat('nonexistent-match', fan1.token, 'Hello');

    if (unauthRes.status !== 401 || emptyRes.status !== 400 || missingMatchRes.status !== 404) {
        throw new Error(
            `Expected 401/400/404, got ${unauthRes.status}/${emptyRes.status}/${missingMatchRes.status}`
        );
    }
    console.log('1/6 Auth (401), validation (400), and unknown match (404) PASSED');

    // 2. Real-time WS chat broadcast (< 1000ms) — Message #1 for fan1
    const ws = await openSocket();
    const tag = crypto.randomUUID().slice(0, 6);
    const firstText = `What a shot! [${tag}-1]`;

    try {
        const wsPromise = waitForChatMessage(ws, firstText);
        const t0 = Date.now();
        const res1 = await postChat('demo', fan1.token, firstText);
        if (res1.status !== 201) {
            throw new Error(`Expected 201 for first message, got ${res1.status}`);
        }
        const wsFrame = await wsPromise;
        const latencyMs = Date.now() - t0;

        if (wsFrame.message.userName !== fan1.name || latencyMs >= 1000) {
            throw new Error(
                `Invalid WS chat frame or slow latency (${latencyMs}ms): ${JSON.stringify(wsFrame)}`
            );
        }
        console.log(`2/6 Realtime WS chat broadcast PASSED (${latencyMs}ms)`);

        // 3. Concurrent burst of 5 more messages (total 6 in 10s -> exactly 4 accepted, 1 rejected with 429)
        const burstTexts = [2, 3, 4, 5, 6].map((n) => `Cheering from the stands! [${tag}-${n}]`);
        const burstResponses = await Promise.all(
            burstTexts.map((txt) => postChat('demo', fan1.token, txt))
        );

        const createdCount = burstResponses.filter((r) => r.status === 201).length;
        const rateLimited = burstResponses.filter((r) => r.status === 429);

        if (createdCount !== 4 || rateLimited.length !== 1) {
            const statuses = burstResponses.map((r) => r.status).join(', ');
            throw new Error(
                `Expected four 201s and one 429 in concurrent burst, got [${statuses}]`
            );
        }

        const retryHeader = rateLimited[0].headers.get('retry-after');
        const rateLimitBody = (await rateLimited[0].json()) as {
            details?: { retryAfterMs?: number };
        };
        const retryAfterMs = rateLimitBody.details?.retryAfterMs ?? 10_000;

        if (!retryHeader || Number(retryHeader) < 1) {
            throw new Error(`Expected valid Retry-After header on 429, got "${retryHeader}"`);
        }
        console.log(
            `3/6 Atomic 5-per-10s sliding-window rate limit PASSED (4x 201 + 1x 429, Retry-After=${retryHeader}s)`
        );

        // 4. Per-user isolation: fan2 must still succeed while fan1 is rate-limited
        const fan2Text = `Fan 2 checking in! [${tag}-f2]`;
        const fan2Res = await postChat('demo', fan2.token, fan2Text);
        if (fan2Res.status !== 201) {
            throw new Error(`Expected 201 for fan2 while fan1 is limited, got ${fan2Res.status}`);
        }
        console.log('4/6 Per-user rate-limit isolation PASSED');

        // 5. Persistence & chronological ordering via GET /api/matches/demo/chat
        const histRes = await fetch(`${BASE_URL}/api/matches/demo/chat?limit=25`);
        if (!histRes.ok) throw new Error(`GET chat failed: ${histRes.status}`);
        const histData = (await histRes.json()) as {
            messages: Array<{ text: string; createdAt: string }>;
        };

        const fan1Persisted = histData.messages.filter((m) => m.text.includes(`[${tag}-`));
        if (fan1Persisted.length !== 6) {
            throw new Error(
                `Expected 6 persisted tagged messages (5 fan1 + 1 fan2), found ${fan1Persisted.length}`
            );
        }
        if (fan1Persisted[0].text !== firstText) {
            throw new Error(`Expected oldest tagged message first, got "${fan1Persisted[0].text}"`);
        }
        console.log('5/6 PostgreSQL persistence & chronological ordering PASSED');

        // 6. Sliding-window expiry: wait for window to open and verify fan1 can send again
        const waitMs = Math.min(11_000, retryAfterMs + 350);
        console.log(`Waiting ${waitMs}ms for sliding window to expire...`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));

        const recoveredRes = await postChat('demo', fan1.token, `Back after cooldown! [${tag}-7]`);
        if (recoveredRes.status !== 201) {
            throw new Error(
                `Expected 201 after sliding window expired, got ${recoveredRes.status}`
            );
        }
        console.log('6/6 Sliding-window expiry & recovery PASSED');
    } finally {
        ws.close();
    }
}

main().catch((err) => {
    console.error('verification FAILED:', err);
    process.exit(1);
});