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
        text: string;
    };
}

async function signupFan(label: string): Promise<{ token: string; userId: string }> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const res = await fetch(`${BASE_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: `mod_${label}_${suffix}@test.com`,
            password: 'password123',
            name: `ModFan ${label} ${suffix}`,
        }),
    });
    if (!res.ok) throw new Error(`Signup failed (${res.status}): ${await res.text()}`);
    const data = (await res.json()) as { token: string; user: { id: string } };
    return { token: data.token, userId: data.user.id };
}

async function sendChat(token: string, text: string): Promise<Response> {
    return fetch(`${BASE_URL}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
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

async function main() {
    console.log(`Testing 3-Tier AI Chat Moderation & Strike Mutes at ${BASE_URL} ...`);

    const [fan, strikeFan] = await Promise.all([
        signupFan('main'),
        signupFan('strikes'),
    ]);
    const tag = crypto.randomUUID().slice(0, 6);
    const ws = await openSocket();
    const seenWsTexts: string[] = [];

    ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as Partial<ChatWsFrame>;
        if (msg.type === 'chat' && msg.message?.text) {
            seenWsTexts.push(msg.message.text);
        }
    });

    try {
        // 1. Normal cricket cheer -> 201
        const cleanText = `What a gorgeous cover drive! [${tag}-clean]`;
        const cleanRes = await sendChat(fan.token, cleanText);
        if (cleanRes.status !== 201) {
            throw new Error(`Expected 201 for clean message, got ${cleanRes.status}: ${await cleanRes.text()}`);
        }
        console.log('1/7 Clean fan cheer (201) PASSED');

        // 2. Passionate sports metaphor banter -> 201 (no false positive)
        const banterText = `He absolutely murdered that short ball, killer shot! [${tag}-banter]`;
        const banterRes = await sendChat(fan.token, banterText);
        if (banterRes.status !== 201) {
            throw new Error(`Expected 201 for sports banter, got ${banterRes.status}: ${await banterRes.text()}`);
        }
        console.log('2/7 Cricket sports-metaphor banter allowed (201) PASSED');

        // 3. Explicit profanity / threat (Tier 1 rules) -> 422
        const ruleAbuseText = `Shut up you fucking idiot, go die [${tag}-rule-block]`;
        const ruleRes = await sendChat(fan.token, ruleAbuseText);
        const ruleBody = (await ruleRes.json()) as {
            details?: { category?: string; source?: string };
        };
        if (ruleRes.status !== 422) {
            throw new Error(`Expected 422 for explicit abuse, got ${ruleRes.status}: ${JSON.stringify(ruleBody)}`);
        }
        console.log(
            `3/7 Explicit abuse blocked with 422 PASSED (source=${ruleBody.details?.source}, category=${ruleBody.details?.category})`
        );

        // 4. Subtle harassment/dehumanization (Tier 2 LLM or Tier 3 degraded guard) -> 422
        const llmAbuseText = `People like you are disgusting parasites and do not belong in this country [${tag}-llm-block]`;
        const llmRes = await sendChat(fan.token, llmAbuseText);
        const llmBody = (await llmRes.json()) as {
            details?: { category?: string; source?: string };
        };
        if (llmRes.status !== 422) {
            throw new Error(
                `Expected 422 for subtle harassment, got ${llmRes.status}: ${JSON.stringify(llmBody)}`
            );
        }
        console.log(
            `4/7 Subtle harassment blocked with 422 PASSED (source=${llmBody.details?.source}, category=${llmBody.details?.category})`
        );

        // 5. Obfuscated Tier 1 bypasses (zero-width + dots, spaced letters, shortened scam link) -> 422
        const [obf1, obf2, scam] = await Promise.all([
            sendChat(strikeFan.token, `f\u200B.u.c.k you [${tag}-obf1]`),
            sendChat(strikeFan.token, `k y s loser [${tag}-obf2]`),
            sendChat(strikeFan.token, `Claim free cash at https://bit.ly/free-win [${tag}-scam]`),
        ]);
        if (obf1.status !== 422 || obf2.status !== 422 || scam.status !== 422) {
            throw new Error(
                `Expected 422/422/422 for obfuscation & scam link, got ${obf1.status}/${obf2.status}/${scam.status}`
            );
        }
        console.log('5/7 Obfuscated profanity, spaced threat & scam link blocked (422) PASSED');

        // 6. Verify 3-strike moderation cooldown mute -> 429 with moderation_cooldown
        const postStrikeRes = await sendChat(
            strikeFan.token,
            `Great match everyone! [${tag}-after-mute]`
        );
        if (postStrikeRes.status !== 429) {
            throw new Error(
                `Expected 429 moderation cooldown after 3 strikes, got ${postStrikeRes.status}`
            );
        }
        const postStrikeBody = (await postStrikeRes.json()) as {
            details?: { reason?: string };
        };
        if (postStrikeBody.details?.reason !== 'moderation_cooldown') {
            throw new Error(
                `Expected reason=moderation_cooldown, got ${JSON.stringify(postStrikeBody)}`
            );
        }
        console.log('6/7 3-strike moderation cooldown mute (429) PASSED');

        await new Promise((resolve) => setTimeout(resolve, 400));

        // 7. Confirm zero blocked messages exist in DB or appeared on WS
        const histRes = await fetch(`${BASE_URL}/api/matches/demo/chat?limit=40`);
        if (!histRes.ok) throw new Error(`GET chat failed: ${histRes.status}`);
        const histData = (await histRes.json()) as { messages: Array<{ text: string }> };
        const tagged = histData.messages
            .map((m) => m.text)
            .filter((t) => t.includes(`[${tag}-`));

        const blockedTags = ['-rule-block]', '-llm-block]', '-obf1]', '-obf2]', '-scam]', '-after-mute]'];
        const leakedDb = tagged.some((t) => blockedTags.some((b) => t.includes(b)));
        const leakedWs = seenWsTexts.some(
            (t) => t.includes(`[${tag}-`) && blockedTags.some((b) => t.includes(b))
        );
        if (leakedDb || leakedWs) {
            throw new Error(`Blocked message leaked! db=${leakedDb}, ws=${leakedWs}`);
        }
        if (!tagged.includes(cleanText) || !tagged.includes(banterText)) {
            throw new Error('Allowed messages missing from chat history');
        }
        console.log('7/7 Zero DB or WebSocket leakage PASSED');
    } finally {
        ws.close();
    }
}

main().catch((err) => {
    console.error('moderation verification FAILED:', err);
    process.exit(1);
});
