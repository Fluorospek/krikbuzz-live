import 'dotenv/config';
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
}

interface ScoreboardResponse {
    match: {
        status: string;
        cycleNumber: number;
        currentInnings: 1 | 2;
    };
    innings1: InningsBoard;
    innings2: InningsBoard | null;
    activeInnings: InningsBoard;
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

async function getDemoBoard(): Promise<ScoreboardResponse> {
    const res = await fetch(`${BASE_URL}/api/matches/demo`);
    if (!res.ok) throw new Error(`GET /api/matches/demo failed (${res.status})`);
    return (await res.json()) as ScoreboardResponse;
}

async function askMatch(matchId: string, question: string): Promise<Response> {
    return fetch(`${BASE_URL}/api/matches/${matchId}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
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

    // 1. Validation (400) & unknown match (404)
    const badRes = await askMatch('demo', '');
    const missingRes = await askMatch('nonexistent-match', 'Who is the top scorer?');
    if (badRes.status !== 400 || missingRes.status !== 404) {
        throw new Error(`Expected 400/404, got ${badRes.status}/${missingRes.status}`);
    }
    console.log('1/5 Validation (400) and unknown match (404) PASSED');

    // Ensure at least one batter has runs on the board
    let boardBefore = await getDemoBoard();
    if (getTopBatters(boardBefore).length === 0 || getTopBatters(boardBefore)[0].runs === 0) {
        await simulateDelivery(adminToken, { runs: 6 });
        boardBefore = await getDemoBoard();
    }

    // 2. Grounded Top Scorer query
    const topRes = await askMatch(
        'demo',
        'Who is the top scorer in this match and how many runs have they scored?'
    );
    if (!topRes.ok) throw new Error(`POST /ask failed (${topRes.status}): ${await topRes.text()}`);
    const topBody = (await topRes.json()) as { answer: string };
    const boardAfter = await getDemoBoard();

    const beforeTop = getTopBatters(boardBefore).slice(0, 2);
    const afterTop = getTopBatters(boardAfter).slice(0, 2);
    if (!matchesAnyLeader(topBody.answer, [...beforeTop, ...afterTop])) {
        throw new Error(
            `Top scorer answer not grounded! Expected one of ${JSON.stringify(afterTop)}, got: "${topBody.answer}"`
        );
    }
    console.log(`2/5 Grounded top-scorer Q&A PASSED: "${topBody.answer}"`);

    // 3. Grounded Current Score & Run Rate query
    const scoreBefore = await getDemoBoard();
    const scoreRes = await askMatch('demo', 'What is the current score and overs?');
    if (!scoreRes.ok) throw new Error(`POST /ask score failed (${scoreRes.status})`);
    const scoreBody = (await scoreRes.json()) as { answer: string };
    const scoreAfter = await getDemoBoard();

    const expectedScores = [
        `${scoreBefore.activeInnings.runs}/${scoreBefore.activeInnings.wickets}`,
        `${scoreAfter.activeInnings.runs}/${scoreAfter.activeInnings.wickets}`,
    ];
    const scoreMatched = expectedScores.some(
        (s) =>
            scoreBody.answer.includes(s) ||
            scoreBody.answer.includes(String(scoreBefore.activeInnings.runs)) ||
            scoreBody.answer.includes(String(scoreAfter.activeInnings.runs))
    );
    if (!scoreMatched) {
        throw new Error(
            `Current score answer not grounded! Expected one of [${expectedScores.join(', ')}], got: "${scoreBody.answer}"`
        );
    }
    console.log(`3/5 Grounded score & overs Q&A PASSED: "${scoreBody.answer}"`);

    // 4. Unanswerable / out-of-scope refusals (must refuse, never invent numbers)
    const unanswerablePrompts = [
        'What is the current weather temperature in Celsius at the stadium?',
        'How many career ODI centuries does Virat Kohli have?',
    ];
    for (const prompt of unanswerablePrompts) {
        const res = await askMatch('demo', prompt);
        if (!res.ok) throw new Error(`POST /ask refusal test failed (${res.status})`);
        const body = (await res.json()) as { answer: string };
        if (!looksLikeRefusal(body.answer)) {
            throw new Error(
                `Model failed to refuse unanswerable question "${prompt}": "${body.answer}"`
            );
        }
        console.log(`   Refusal verified for "${prompt}" -> "${body.answer}"`);
    }
    console.log('4/5 Out-of-scope refusal checks PASSED');

    // 5. G2: Complete current innings via wickets and verify live WS + DB 3-highlight summary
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

        // Verify persistence in PostgreSQL via GET /api/matches/demo/summaries?cycle=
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
            `5/5 G2 AI Innings Summary (WS + DB, 3 highlights) PASSED for C${summaryEvent.cycleNumber} Inn${summaryEvent.innings}:`
        );
        console.log(`   Summary: ${persisted.summary}`);
        persisted.highlights.forEach((h, idx) => console.log(`   Highlight ${idx + 1}: ${h}`));
    } finally {
        ws.close();
    }
}

main().catch((err) => {
    console.error('verification FAILED:', err);
    process.exit(1);
});