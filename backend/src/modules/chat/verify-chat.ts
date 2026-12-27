import 'dotenv/config';
import crypto from 'crypto';
import WebSocket from 'ws';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_BASE = BASE_URL.replace(/^http/, 'ws');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'OkPassword@123';

interface ChatMessageDto {
    id: string;
    userId: string;
    userName: string;
    userRole?: 'fan' | 'admin';
    text: string;
    createdAt: string;
    replyTo?: {
        id: string;
        userName: string;
        textPreview: string;
        isDeleted: boolean;
    } | null;
    reactions?: Array<{ emoji: string; count: number; reactedByMe?: boolean }>;
}

interface ChatWsFrame {
    type: 'chat' | 'chat_deleted' | 'chat_reaction';
    matchId: string;
    message?: ChatMessageDto;
    messageId?: string;
    reactions?: Array<{ emoji: string; count: number }>;
}

interface ChatListDto {
    matchId: string;
    messages: ChatMessageDto[];
    hasMore: boolean;
    oldestId: string | null;
    newestId: string | null;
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

async function loginAdmin(): Promise<{ token: string; userId: string }> {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    if (!res.ok) throw new Error(`Admin login failed (${res.status}): ${await res.text()}`);
    const data = (await res.json()) as { token: string; user: { id: string } };
    return { token: data.token, userId: data.user.id };
}

async function postChat(
    matchId: string,
    token: string | null,
    body: Record<string, unknown>
): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    return fetch(`${BASE_URL}/api/matches/${matchId}/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
    });
}

function openSocket(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    });
}

function waitForWsEvent(
    ws: WebSocket,
    predicate: (msg: ChatWsFrame) => boolean,
    label: string,
    timeoutMs = 3000
): Promise<ChatWsFrame> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off('message', onMsg);
            reject(new Error(`Timed out waiting for WS event: ${label}`));
        }, timeoutMs);

        const onMsg = (raw: WebSocket.RawData) => {
            const msg = JSON.parse(raw.toString()) as ChatWsFrame;
            if (predicate(msg)) {
                clearTimeout(timer);
                ws.off('message', onMsg);
                resolve(msg);
            }
        };

        ws.on('message', onMsg);
    });
}

async function main() {
    console.log(`Testing Fan Chat (Phase 1 + 2 + 3) at ${BASE_URL} ...`);

    const [fan1, fan2, fan3, admin] = await Promise.all([
        signupFan('One'),
        signupFan('Two'),
        signupFan('Ops'),
        loginAdmin(),
    ]);

    // 1. Auth (401), empty/invisible-only text (400), unknown match (404), conflicting cursors (400)
    const [unauthRes, emptyRes, invisibleRes, missingMatchRes, badCursorRes] =
        await Promise.all([
            postChat('demo', null, { text: 'Hello' }),
            postChat('demo', fan1.token, { text: '   ' }),
            postChat('demo', fan1.token, { text: '\u200B\u200C\uFEFF   ' }),
            postChat('nonexistent-match', fan1.token, { text: 'Hello' }),
            fetch(`${BASE_URL}/api/matches/demo/chat?beforeId=10&afterId=5`),
        ]);

    if (
        unauthRes.status !== 401 ||
        emptyRes.status !== 400 ||
        invisibleRes.status !== 400 ||
        missingMatchRes.status !== 404 ||
        badCursorRes.status !== 400
    ) {
        throw new Error(
            `Expected 401/400/400/404/400, got ${unauthRes.status}/${emptyRes.status}/${invisibleRes.status}/${missingMatchRes.status}/${badCursorRes.status}`
        );
    }
    console.log('1/10 Auth, sanitization (invisible-only), 404 & cursor validation PASSED');

    const ws = await openSocket();
    const tag = crypto.randomUUID().slice(0, 6);
    const firstText = `What a shot! [${tag}-1]`;
    const clientMsgId = crypto.randomUUID();

    try {
        // 2. Real-time WS broadcast + X-RateLimit-* headers + idempotent replay
        const wsPromise = waitForWsEvent(
            ws,
            (m) => m.type === 'chat' && m.message?.text === firstText,
            'first chat message'
        );
        const t0 = Date.now();
        const res1 = await postChat('demo', fan1.token, {
            text: firstText,
            clientMessageId: clientMsgId,
        });
        if (res1.status !== 201) {
            throw new Error(`Expected 201 for first message, got ${res1.status}`);
        }
        if (
            !res1.headers.get('x-ratelimit-limit') ||
            !res1.headers.get('x-ratelimit-remaining') ||
            !res1.headers.get('x-ratelimit-reset')
        ) {
            throw new Error('Expected X-RateLimit-* headers on 201 response');
        }
        const firstPayload = (await res1.json()) as { message: ChatMessageDto };
        const wsFrame = await wsPromise;
        const latencyMs = Date.now() - t0;

        if (wsFrame.message?.userName !== fan1.name || latencyMs >= 1000) {
            throw new Error(`Invalid WS frame or slow latency (${latencyMs}ms)`);
        }

        // Idempotent replay with same clientMessageId -> 200 with same message ID (no quota burned)
        const replayRes = await postChat('demo', fan1.token, {
            text: firstText,
            clientMessageId: clientMsgId,
        });
        if (replayRes.status !== 200) {
            throw new Error(`Expected 200 on idempotent replay, got ${replayRes.status}`);
        }
        const replayBody = (await replayRes.json()) as { message: ChatMessageDto };
        if (replayBody.message.id !== firstPayload.message.id) {
            throw new Error('Idempotent replay returned a different message ID');
        }
        console.log(`2/10 WS broadcast (${latencyMs}ms), X-RateLimit-* & idempotent replay PASSED`);

        // 3. Exact-duplicate spam throttle (15s window) -> 429
        const dupRes = await postChat('demo', fan1.token, {
            text: firstText.toUpperCase(),
        });
        if (dupRes.status !== 429) {
            throw new Error(`Expected 429 for exact duplicate text, got ${dupRes.status}`);
        }
        const dupBody = (await dupRes.json()) as { details?: { reason?: string } };
        if (dupBody.details?.reason !== 'duplicate_message') {
            throw new Error(`Expected reason=duplicate_message, got ${JSON.stringify(dupBody)}`);
        }
        console.log('3/10 Exact-duplicate spam throttle (429) PASSED');

        // 4. Reply-to-message & emoji reaction toggle + WS broadcasts + optionalAuth reactedByMe
        const replyText = `Totally agree! [${tag}-reply]`;
        const replyRes = await postChat('demo', fan2.token, {
            text: replyText,
            replyToId: firstPayload.message.id,
        });
        if (replyRes.status !== 201) {
            throw new Error(`Expected 201 for reply, got ${replyRes.status}: ${await replyRes.text()}`);
        }
        const replyBody = (await replyRes.json()) as { message: ChatMessageDto };
        if (
            replyBody.message.replyTo?.id !== firstPayload.message.id ||
            replyBody.message.replyTo?.isDeleted !== false
        ) {
            throw new Error(`Invalid replyTo preview: ${JSON.stringify(replyBody.message.replyTo)}`);
        }

        const reactWsPromise = waitForWsEvent(
            ws,
            (m) =>
                m.type === 'chat_reaction' &&
                m.messageId === firstPayload.message.id &&
                Boolean(m.reactions?.some((r) => r.emoji === '🔥' && r.count === 1)),
            'chat_reaction add'
        );
        const reactRes = await fetch(
            `${BASE_URL}/api/matches/demo/chat/${firstPayload.message.id}/reactions`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${fan2.token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ emoji: '🔥' }),
            }
        );
        if (reactRes.status !== 200) {
            throw new Error(`Expected 200 for reaction toggle, got ${reactRes.status}`);
        }
        await reactWsPromise;

        const authHistRes = await fetch(`${BASE_URL}/api/matches/demo/chat?limit=20`, {
            headers: { Authorization: `Bearer ${fan2.token}` },
        });
        const authHist = (await authHistRes.json()) as ChatListDto;
        const reactedMsg = authHist.messages.find((m) => m.id === firstPayload.message.id);
        if (!reactedMsg?.reactions?.some((r) => r.emoji === '🔥' && r.reactedByMe === true)) {
            throw new Error('Expected reactedByMe=true for fan2 on GET /chat');
        }
        console.log('4/10 Reply-to-message & emoji reactions + WS + optionalAuth PASSED');

        // 5. Concurrent burst from fan3 -> 5x 201 + 1x 429 with X-RateLimit-* headers
        const burstResponses = await Promise.all(
            [1, 2, 3, 4, 5, 6].map((n) =>
                postChat('demo', fan3.token, { text: `Cheering live! [${tag}-b${n}]` })
            )
        );
        const createdCount = burstResponses.filter((r) => r.status === 201).length;
        const rateLimited = burstResponses.filter((r) => r.status === 429);
        if (createdCount !== 5 || rateLimited.length !== 1) {
            throw new Error(
                `Expected 5x201 + 1x429, got [${burstResponses.map((r) => r.status).join(', ')}]`
            );
        }
        if (
            !rateLimited[0].headers.get('retry-after') ||
            rateLimited[0].headers.get('x-ratelimit-remaining') !== '0' ||
            !rateLimited[0].headers.get('x-ratelimit-limit')
        ) {
            throw new Error('Expected Retry-After and X-RateLimit-* headers on 429');
        }
        console.log('5/10 Atomic 5/10s sliding window + 429 headers PASSED');

        // 6. Cursor pagination (beforeId / afterId / hasMore)
        const page1Res = await fetch(`${BASE_URL}/api/matches/demo/chat?limit=2`);
        const page1 = (await page1Res.json()) as ChatListDto;
        if (page1.messages.length !== 2 || !page1.oldestId || !page1.hasMore) {
            throw new Error(`Invalid first page cursor response: ${JSON.stringify(page1)}`);
        }
        const page2Res = await fetch(
            `${BASE_URL}/api/matches/demo/chat?limit=2&beforeId=${page1.oldestId}`
        );
        const page2 = (await page2Res.json()) as ChatListDto;
        if (
            page2.messages.length === 0 ||
            BigInt(page2.messages[page2.messages.length - 1].id) >= BigInt(page1.oldestId)
        ) {
            throw new Error('beforeId cursor did not return strictly older messages');
        }
        const catchupRes = await fetch(
            `${BASE_URL}/api/matches/demo/chat?limit=10&afterId=${page1.oldestId}`
        );
        const catchup = (await catchupRes.json()) as ChatListDto;
        if (
            catchup.messages.length === 0 ||
            BigInt(catchup.messages[0].id) <= BigInt(page1.oldestId)
        ) {
            throw new Error('afterId cursor did not return strictly newer messages');
        }
        console.log('6/10 Cursor pagination (beforeId / afterId / hasMore) PASSED');

        // 7. Admin-only soft-delete (author fan1 gets 403; admin gets 200 + WS chat_deleted)
        const authorDelRes = await fetch(
            `${BASE_URL}/api/matches/demo/chat/${firstPayload.message.id}`,
            {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${fan1.token}` },
            }
        );
        if (authorDelRes.status !== 403) {
            throw new Error(
                `Expected 403 when non-admin author deletes message, got ${authorDelRes.status}`
            );
        }

        const delWsPromise = waitForWsEvent(
            ws,
            (m) => m.type === 'chat_deleted' && m.messageId === firstPayload.message.id,
            'chat_deleted'
        );
        const adminDelRes = await fetch(
            `${BASE_URL}/api/matches/demo/chat/${firstPayload.message.id}`,
            {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${admin.token}` },
            }
        );
        if (adminDelRes.status !== 200) {
            throw new Error(`Expected 200 for admin delete, got ${adminDelRes.status}`);
        }
        await delWsPromise;

        // Verify deleted message is absent & reply preview is scrubbed to isDeleted=true
        const afterDelRes = await fetch(`${BASE_URL}/api/matches/demo/chat?limit=30`);
        const afterDel = (await afterDelRes.json()) as ChatListDto;
        if (afterDel.messages.some((m) => m.id === firstPayload.message.id)) {
            throw new Error('Soft-deleted message still appears in GET /chat');
        }
        const childReply = afterDel.messages.find((m) => m.id === replyBody.message.id);
        if (childReply && childReply.replyTo?.isDeleted !== true) {
            throw new Error('Child reply preview was not marked isDeleted after parent removal');
        }
        // Replaying deleted clientMessageId returns 410
        const replayDeletedRes = await postChat('demo', fan1.token, {
            text: firstText,
            clientMessageId: clientMsgId,
        });
        if (replayDeletedRes.status !== 410) {
            throw new Error(`Expected 410 replaying deleted clientMessageId, got ${replayDeletedRes.status}`);
        }
        console.log('7/10 Admin-only soft-delete (author=403, admin=200, WS, quote scrub, replay=410) PASSED');

        // 8. Admin mute & unmute (fan gets 403; muted fan2 gets 429; after unmute gets 201)
        const fanMuteAttempt = await fetch(`${BASE_URL}/api/matches/demo/chat/mutes`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${fan1.token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ userId: fan2.userId, durationSeconds: 60 }),
        });
        if (fanMuteAttempt.status !== 403) {
            throw new Error(`Expected 403 for fan mute attempt, got ${fanMuteAttempt.status}`);
        }

        const muteRes = await fetch(`${BASE_URL}/api/matches/demo/chat/mutes`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${admin.token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ userId: fan2.userId, durationSeconds: 60 }),
        });
        if (muteRes.status !== 200) {
            throw new Error(`Expected 200 for admin mute, got ${muteRes.status}`);
        }
        const mutedPostRes = await postChat('demo', fan2.token, {
            text: `Trying while muted [${tag}]`,
        });
        if (mutedPostRes.status !== 429) {
            throw new Error(`Expected 429 while muted, got ${mutedPostRes.status}`);
        }
        const unmuteRes = await fetch(
            `${BASE_URL}/api/matches/demo/chat/mutes/${fan2.userId}`,
            {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${admin.token}` },
            }
        );
        if (unmuteRes.status !== 200) {
            throw new Error(`Expected 200 for admin unmute, got ${unmuteRes.status}`);
        }
        const postUnmuteRes = await postChat('demo', fan2.token, {
            text: `Back after unmute! [${tag}]`,
        });
        if (postUnmuteRes.status !== 201) {
            throw new Error(`Expected 201 after unmute, got ${postUnmuteRes.status}`);
        }
        console.log('8/10 Admin mute & unmute lifecycle PASSED');

        // 9. Per-user isolation: fan1 stays unmuted while fan3 is rate-limited
        const isolatedRes = await postChat('demo', fan1.token, {
            text: `Fan 1 isolated check [${tag}]`,
        });
        if (isolatedRes.status !== 201) {
            throw new Error(`Expected 201 for fan1 isolation check, got ${isolatedRes.status}`);
        }
        console.log('9/10 Per-user isolation PASSED');

        // 10. Sliding-window expiry recovery for fan3
        const retryBody = (await rateLimited[0].json()) as {
            details?: { retryAfterMs?: number };
        };
        const waitMs = Math.min(11_000, (retryBody.details?.retryAfterMs ?? 10_000) + 350);
        console.log(`Waiting ${waitMs}ms for fan3 sliding window to expire...`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        const recoveredRes = await postChat('demo', fan3.token, {
            text: `Recovered after cooldown! [${tag}]`,
        });
        if (recoveredRes.status !== 201) {
            throw new Error(`Expected 201 after window expiry, got ${recoveredRes.status}`);
        }
        console.log('10/10 Sliding-window expiry & recovery PASSED');
    } finally {
        ws.close();
    }
}

main().catch((err) => {
    console.error('chat verification FAILED:', err);
    process.exit(1);
});
