import 'dotenv/config';
import crypto from 'crypto';
import WebSocket from 'ws';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_BASE = BASE_URL.replace(/^http/, 'ws');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'OkPassword@123';

interface Batter {
    name: string;
    runs: number;
    balls: number;
}

interface InningsBoard {
    innings: 1 | 2;
    battingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    batters: Batter[];
    overRuns: Record<number, number>;
}

interface ScoreboardResponse {
    match: {
        status: string;
        cycleNumber: number;
        currentInnings: 1 | 2;
        lastSeq: number;
    };
    innings1: InningsBoard;
    innings2: InningsBoard | null;
    activeInnings: InningsBoard;
}

interface AskResponseBody {
    matchId: string;
    answer: string;
    status: 'answered' | 'refused';
    source: 'llm' | 'cache' | 'fallback';
    asOf: {
        cycleNumber: number;
        seq: number;
        innings: 1 | 2;
        score: string;
        overs: string;
        status: string;
    };
    citations: Array<{ label: string; value: string }>;
    followUps: string[];
    verified: boolean;
}

interface InningsSummaryWsFrame {
    type: 'innings_summary';
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    summary: string;
    highlights: string[];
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

async function signupFan(prefix: string): Promise<string> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const res = await fetch(`${BASE_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: `${prefix}_${suffix}@ask.krikbuzz.live`,
            password: 'password123',
            name: `Ask ${prefix} ${suffix}`,
        }),
    });
    if (res.status !== 201) {
        throw new Error(`Fan signup failed (${res.status}): ${await res.text()}`);
    }
    return ((await res.json()) as { token: string }).token;
}

async function getDemoBoard(): Promise<ScoreboardResponse> {
    const res = await fetch(`${BASE_URL}/api/matches/demo`);
    if (!res.ok) throw new Error(`GET /api/matches/demo failed (${res.status})`);
    return (await res.json()) as ScoreboardResponse;
}

async function askMatch(
    matchId: string,
    question: string,
    token?: string,
    history?: Array<{ question: string; answer: string }>
): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(`${BASE_URL}/api/matches/${matchId}/ask`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            question,
            ...(history ? { history } : {}),
        }),
    });
}

async function simulateDelivery(
    token: string,
    payload: Record<string, unknown>
): Promise<{ inningsCompleted: boolean; matchCompleted: boolean }> {
    const res = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Simulate failed (${res.status}): ${await res.text()}`);
    return (await res.json()) as { inningsCompleted: boolean; matchCompleted: boolean };
}

function getTopBatters(board: ScoreboardResponse): Batter[] {
    const all = [
        ...board.innings1.batters,
        ...(board.innings2 ? board.innings2.batters : []),
    ];
    return all.sort((a, b) => b.runs - a.runs || a.balls - b.balls);
}

function matchesAnyLeader(answer: string, candidates: Batter[]): boolean {
    const lower = answer.toLowerCase();
    return candidates.some((b) => {
        const tokens = b.name
            .toLowerCase()
            .split(/\s+/)
            .filter((t) => t.length >= 3);
        const lastToken = tokens[tokens.length - 1] ?? b.name.toLowerCase();
        return lower.includes(lastToken) && lower.includes(String(b.runs));
    });
}

function looksLikeRefusal(answer: string): boolean {
    const lower = answer.toLowerCase();
    return (
        lower.includes('not available') ||
        lower.includes('cannot answer') ||
        lower.includes("can't answer") ||
        lower.includes('do not have') ||
        lower.includes("don't have") ||
        lower.includes('no information') ||
        lower.includes('not present') ||
        lower.includes('not in the') ||
        lower.includes('not included') ||
        lower.includes('unable to answer') ||
        lower.includes('only answer')
    );
}

function assertAskEnvelope(body: AskResponseBody, expectedStatus?: 'answered' | 'refused'): void {
    if (
        typeof body.matchId !== 'string' ||
        typeof body.answer !== 'string' ||
        (body.status !== 'answered' && body.status !== 'refused') ||
        (body.source !== 'llm' && body.source !== 'cache' && body.source !== 'fallback') ||
        typeof body.asOf?.seq !== 'number' ||
        typeof body.asOf?.cycleNumber !== 'number' ||
        !Array.isArray(body.citations) ||
        !Array.isArray(body.followUps) ||
        typeof body.verified !== 'boolean'
    ) {
        throw new Error(`Invalid enriched Ask response envelope: ${JSON.stringify(body)}`);
    }
    if (expectedStatus && body.status !== expectedStatus) {
        throw new Error(`Expected status="${expectedStatus}", got "${body.status}" (${body.answer})`);
    }
}

function openSocket(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    });
}

async function main() {
    console.log(`Testing M6b Ask the Match & G2 Innings Summaries at ${BASE_URL} ...`);

    const adminToken = await loginAdmin();
    const fanToken = await signupFan('main');

    // 1. Auth (401 guest), validation (400), unknown match (404)
    const unauthRes = await askMatch('demo', 'Who is the top scorer?');
    const badRes = await askMatch('demo', '', fanToken);
    const missingRes = await askMatch('nonexistent-match', 'Who is the top scorer?', fanToken);
    if (unauthRes.status !== 401 || badRes.status !== 400 || missingRes.status !== 404) {
        throw new Error(
            `Expected 401/400/404, got ${unauthRes.status}/${badRes.status}/${missingRes.status}`
        );
    }
    console.log('1/7 Auth (401), validation (400), and unknown match (404) PASSED');

    // Ensure at least one batter has runs on the board
    let boardBefore = await getDemoBoard();
    if (getTopBatters(boardBefore).length === 0 || getTopBatters(boardBefore)[0].runs === 0) {
        await simulateDelivery(adminToken, { runs: 6 });
        boardBefore = await getDemoBoard();
    }

    // 2. Grounded Top Scorer query + enriched response fields
    const topRes = await askMatch(
        'demo',
        'Who is the top scorer in this match and how many runs have they scored?',
        fanToken
    );
    if (!topRes.ok) throw new Error(`POST /ask failed (${topRes.status}): ${await topRes.text()}`);
    const topBody = (await topRes.json()) as AskResponseBody;
    assertAskEnvelope(topBody, 'answered');
    const boardAfter = await getDemoBoard();

    const beforeTop = getTopBatters(boardBefore).slice(0, 2);
    const afterTop = getTopBatters(boardAfter).slice(0, 2);
    if (!matchesAnyLeader(topBody.answer, [...beforeTop, ...afterTop])) {
        throw new Error(
            `Top scorer answer not grounded! Expected one of ${JSON.stringify(afterTop)}, got: "${topBody.answer}"`
        );
    }
    console.log(`2/7 Grounded top-scorer Q&A (${topBody.source}) PASSED: "${topBody.answer}"`);

    // 3. In-scope stat suite (best economy, highest over, boundaries, specific over 1)
    const ecoRes = await askMatch('demo', 'Which bowler has the best economy?', fanToken);
    const highOverRes = await askMatch('demo', 'What is the highest scoring over?', fanToken);
    const boundaryRes = await askMatch('demo', 'How many boundaries have been hit?', fanToken);
    const over1Res = await askMatch('demo', 'How many runs were scored in innings 1 over 1?', fanToken);

    for (const [label, r] of [
        ['economy', ecoRes],
        ['highest over', highOverRes],
        ['boundaries', boundaryRes],
        ['over 1', over1Res],
    ] as const) {
        if (!r.ok) throw new Error(`POST /ask (${label}) failed (${r.status})`);
        const body = (await r.json()) as AskResponseBody;
        assertAskEnvelope(body, 'answered');
        if (label === 'over 1') {
            const boardNow = await getDemoBoard();
            const over1Runs = boardNow.innings1.overRuns[1];
            if (over1Runs !== undefined && !body.answer.includes(String(over1Runs))) {
                throw new Error(
                    `Over 1 answer mismatch! Expected ${over1Runs} runs in "${body.answer}"`
                );
            }
        }
    }
    console.log('3/7 All in-scope stat queries (economy, highest over, boundaries, over 1) PASSED');

    // 4. Multi-turn follow-up with pronoun resolution
    const leader = afterTop[0];
    const followUpRes = await askMatch(
        'demo',
        'How many boundaries has he hit?',
        fanToken,
        [
            {
                question: `How is ${leader.name} batting?`,
                answer: `${leader.name} has scored ${leader.runs} runs off ${leader.balls} balls.`,
            },
        ]
    );
    if (!followUpRes.ok) throw new Error(`Follow-up /ask failed (${followUpRes.status})`);
    const followUpBody = (await followUpRes.json()) as AskResponseBody;
    assertAskEnvelope(followUpBody, 'answered');
    console.log(`4/7 Multi-turn follow-up PASSED: "${followUpBody.answer}"`);

    // 5. Cache check (repeat identical question quickly before seq moves)
    const cacheQ = 'What is the current score and overs?';
    const c1 = (await (await askMatch('demo', cacheQ, fanToken)).json()) as AskResponseBody;
    assertAskEnvelope(c1, 'answered');
    const c2 = (await (await askMatch('demo', cacheQ, fanToken)).json()) as AskResponseBody;
    assertAskEnvelope(c2, 'answered');
    if (c1.source === 'llm' && c1.asOf.seq === c2.asOf.seq && c2.source !== 'cache') {
        throw new Error(`Expected cache hit at seq=${c1.asOf.seq}, got source="${c2.source}"`);
    }
    console.log(`5/7 Cache verification PASSED (first=${c1.source}, second=${c2.source}, sameSeq=${c1.asOf.seq === c2.asOf.seq})`);

    // 6. Out-of-scope refusal checks
    const unanswerablePrompts = [
        'What is the current weather temperature in Celsius at the stadium?',
        'How many career ODI centuries does Virat Kohli have?',
    ];
    for (const prompt of unanswerablePrompts) {
        const res = await askMatch('demo', prompt, fanToken);
        if (!res.ok) throw new Error(`POST /ask refusal test failed (${res.status})`);
        const body = (await res.json()) as AskResponseBody;
        assertAskEnvelope(body, 'refused');
        if (!looksLikeRefusal(body.answer)) {
            throw new Error(
                `Model failed to refuse unanswerable question "${prompt}": "${body.answer}"`
            );
        }
        console.log(`   Refusal verified for "${prompt}" -> "${body.answer}"`);
    }
    console.log('6/7 Out-of-scope refusal checks PASSED');

    // 7. G2: Complete current innings via wickets and verify live WS + DB 3-highlight summary
    const ws = await openSocket();
    let wsSummary: InningsSummaryWsFrame | null = null;

    const wsSummaryPromise = new Promise<InningsSummaryWsFrame>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error('Timed out waiting for WS innings_summary event'));
        }, 12_000);

        ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString()) as Partial<InningsSummaryWsFrame>;
            if (msg.type === 'innings_summary') {
                wsSummary = msg as InningsSummaryWsFrame;
                clearTimeout(timer);
                resolve(wsSummary);
            }
        });
    });

    try {
        for (let i = 0; i < 11; i++) {
            if (wsSummary) break;
            const sim = await simulateDelivery(adminToken, {
                runs: 0,
                wicket: true,
                wicketType: 'bowled',
            });
            if (sim.inningsCompleted) {
                break;
            }
        }

        const summaryEvent = await wsSummaryPromise;
        if (
            !summaryEvent.summary ||
            !Array.isArray(summaryEvent.highlights) ||
            summaryEvent.highlights.length !== 3
        ) {
            throw new Error(
                `Invalid innings_summary payload (expected 3 highlights): ${JSON.stringify(summaryEvent)}`
            );
        }

        const dbRes = await fetch(
            `${BASE_URL}/api/matches/demo/summaries?cycle=${summaryEvent.cycleNumber}`
        );
        if (!dbRes.ok) throw new Error(`GET summaries failed (${dbRes.status})`);
        const dbData = (await dbRes.json()) as {
            summaries: Array<{ innings: number; summary: string; highlights: string[] }>;
        };

        const persisted = dbData.summaries.find((s) => s.innings === summaryEvent.innings);
        if (!persisted || persisted.highlights.length !== 3) {
            throw new Error(
                `Innings summary not persisted in DB for C${summaryEvent.cycleNumber} Inn${summaryEvent.innings}`
            );
        }

        console.log(
            `7/7 G2 AI Innings Summary (WS + DB, 3 highlights) PASSED for C${summaryEvent.cycleNumber} Inn${summaryEvent.innings}`
        );
    } finally {
        ws.close();
    }

    // Rate-limit check (dedicated fresh user so main test quota isn't affected)
    const rlToken = await signupFan('rl');
    let hit429 = false;
    let retryAfter: string | null = null;
    for (let i = 0; i < 21; i++) {
        const res = await askMatch('demo', 'What is the weather at the stadium?', rlToken);
        if (res.status === 429) {
            hit429 = true;
            retryAfter = res.headers.get('retry-after');
            break;
        }
        if (res.status !== 200) {
            throw new Error(`Unexpected status ${res.status} during /ask rate-limit test`);
        }
    }
    if (!hit429 || !retryAfter) {
        throw new Error(`Expected 429 + Retry-After on 21st /ask call (hit429=${hit429}, retryAfter=${retryAfter})`);
    }
    console.log(`Bonus: /ask rate limit (20/min -> 429, Retry-After=${retryAfter}) PASSED`);
}

main().catch((err) => {
    console.error('verification FAILED:', err);
    process.exit(1);
});
