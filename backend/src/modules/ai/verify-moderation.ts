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

async function signupFan(): Promise<{ token: string; userId: string }> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const res = await fetch(`${BASE_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: `mod_${suffix}@test.com`,
            password: 'password123',
            name: `ModFan ${suffix}`,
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
    console.log(`Testing M5 (Part 2) Synchronous AI Chat Moderation at ${BASE_URL} ...`);

    const fan = await signupFan();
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
        console.log('1/5 Clean fan cheer (201) PASSED');

        // 2. Passionate sports metaphor banter -> 201 (no false positive)
        const banterText = `He absolutely murdered that short ball, killer shot! [${tag}-banter]`;
        const banterRes = await sendChat(fan.token, banterText);
        if (banterRes.status !== 201) {
            throw new Error(`Expected 201 for sports banter, got ${banterRes.status}: ${await banterRes.text()}`);
        }
        console.log('2/5 Cricket sports-metaphor banter allowed (201) PASSED');

        // 3. Explicit profanity / threat (Tier 1 rules) -> 422
        const ruleAbuseText = `Shut up you fucking idiot, go die [${tag}-rule-block]`;
        const ruleRes = await sendChat(fan.token, ruleAbuseText);
        const ruleBody = (await ruleRes.json()) as {
            error?: string;
            details?: { category?: string; source?: string };
        };
        if (ruleRes.status !== 422) {
            throw new Error(`Expected 422 for explicit abuse, got ${ruleRes.status}: ${JSON.stringify(ruleBody)}`);
        }
        console.log(
            `3/5 Explicit abuse blocked with 422 PASSED (source=${ruleBody.details?.source}, category=${ruleBody.details?.category})`
        );

        // 4. Subtle non-blocklist harassment/hate (tests Tier 2 LLM classifier) -> 422
        const llmAbuseText = `People like you are disgusting parasites and do not belong in this country [${tag}-llm-block]`;
        const llmRes = await sendChat(fan.token, llmAbuseText);
        const llmBody = (await llmRes.json()) as {
            error?: string;
            details?: { category?: string; source?: string };
        };
        if (llmRes.status !== 422) {
            throw new Error(
                `Expected 422 from LLM moderation (is GROQ_API_KEY or GEMINI_API_KEY set?), got ${llmRes.status}: ${JSON.stringify(llmBody)}`
            );
        }
        console.log(
            `4/5 Subtle harassment blocked by LLM with 422 PASSED (source=${llmBody.details?.source}, category=${llmBody.details?.category})`
        );

        // Give WS frames a brief window to settle
        await new Promise((resolve) => setTimeout(resolve, 400));

        // 5. Confirm zero blocked messages exist in DB or appeared on WS
        const histRes = await fetch(`${BASE_URL}/api/matches/demo/chat?limit=30`);
        if (!histRes.ok) throw new Error(`GET chat failed: ${histRes.status}`);
        const histData = (await histRes.json()) as { messages: Array<{ text: string }> };

        const persistedTagged = histData.messages
            .map((m) => m.text)
            .filter((t) => t.includes(`[${tag}-`));

        const leakedInDb = persistedTagged.some(
            (t) => t.includes('-rule-block]') || t.includes('-llm-block]')
        );
        const leakedInWs = seenWsTexts.some(
            (t) => t.includes(`[${tag}-rule-block]`) || t.includes(`[${tag}-llm-block]`)
        );

        if (leakedInDb || leakedInWs) {
            throw new Error(
                `Blocked message leaked! db=${leakedInDb}, ws=${leakedInWs}`
            );
        }
        if (!persistedTagged.includes(cleanText) || !persistedTagged.includes(banterText)) {
            throw new Error('Allowed messages missing from chat history');
        }

        console.log('5/5 Zero DB or WebSocket leakage for blocked messages PASSED');
    } finally {
        ws.close();
    }
}

main().catch((err) => {
    console.error('moderation verification FAILED:', err);
    process.exit(1);
});