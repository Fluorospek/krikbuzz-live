import { pool } from '../../db/pool';
import { redis } from '../../db/redis';
import { BallRecordedEvent, cricketEvents } from '../cricket/cricket.events';
import { BallRecord } from '../cricket/cricket.types';
import { publishMatchEvent } from '../realtime/realtime.bridge';
import { wsHub } from '../realtime/ws.hub';
import { generateText, isLlmConfigured } from './llm.client';

const ACTIVE_AUDIENCE_TTL_SEC = 90;
const MAX_IN_FLIGHT_LLM = 2;
const LLM_COOLDOWN_MS = 15_000;
// Keep commentary well under free-tier RPM/RPD caps so critical requests (moderation, ask, summary) keep quota
const AUTO_COMMENTARY_LLM_INTERVAL_MS = 20_000;
const ADMIN_COMMENTARY_LLM_INTERVAL_MS = 8_000;

let commentaryUnsubscribe: (() => void) | null = null;
let inFlightLlm = 0;
let llmCooldownUntil = 0;
let lastAutoLlmAt = 0;
let lastAdminLlmAt = 0;

function activeKey(matchId: string): string {
    return `krikbuzz:active:match:${matchId}`;
}

/**
 * Fire-and-forget marker called on WS connect/heartbeat and match REST reads
 * so LLM commentary activates automatically whenever anyone is watching.
 */
export function markMatchActive(matchId: string): void {
    void redis.set(activeKey(matchId), '1', 'EX', ACTIVE_AUDIENCE_TTL_SEC).catch((err) => {
        console.error(`[Commentary] Failed marking match "${matchId}" active:`, err);
    });
}

async function hasActiveAudience(matchId: string): Promise<boolean> {
    if (wsHub.getMatchSubscriberCount(matchId) > 0) {
        return true;
    }

    try {
        const exists = await redis.exists(activeKey(matchId));
        return exists === 1;
    } catch (err) {
        console.error(`[Commentary] Failed checking active audience for "${matchId}":`, err);
        return false;
    }
}

function formatOverBall(ball: BallRecord): string {
    return `${ball.overNumber - 1}.${ball.ballInOver}`;
}

function sanitizeSingleLine(raw: string): string {
    const cleaned = raw
        .replace(/\r?\n+/g, ' ')
        .replace(/^["'`]+|["'`]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (cleaned.length <= 220) {
        return cleaned;
    }
    return `${cleaned.slice(0, 217).trimEnd()}...`;
}

/**
 * Deterministic, strictly ball-data-only fallback used when idle overnight,
 * when no LLM key is set, or during transient upstream rate limits.
 */
export function buildFallbackCommentary(ball: BallRecord): string {
    const overLabel = formatOverBall(ball);
    const {
        bowler,
        striker,
        runsBatter,
        runsExtras,
        runsTotal,
        extraType,
        isWicket,
        wicketType,
        dismissedBatter,
    } = ball;

    if (isWicket) {
        const outName = dismissedBatter ?? striker;
        const runsNote = runsTotal > 0 ? ` (${runsTotal} run${runsTotal === 1 ? '' : 's'} added)` : '';
        switch (wicketType) {
            case 'bowled':
                return `${overLabel}: WICKET! ${bowler} bowls ${outName} right through the gate${runsNote}.`;
            case 'lbw':
                return `${overLabel}: WICKET! ${bowler} traps ${outName} LBW${runsNote}.`;
            case 'stumped':
                return `${overLabel}: WICKET! ${outName} is stumped off ${bowler}${runsNote}.`;
            case 'runout':
                return `${overLabel}: WICKET! ${outName} is run out on ${bowler}'s delivery${runsNote}.`;
            default:
                return `${overLabel}: WICKET! ${outName} is caught off ${bowler}${runsNote}.`;
        }
    }

    if (extraType === 'wide') {
        const extraText = runsExtras === 1 ? 'a wide' : `${runsExtras} wides`;
        return `${overLabel}: ${bowler} strays off line — ${extraText} signaled against ${striker}.`;
    }

    if (extraType === 'noball') {
        const batNote =
            runsBatter > 0
                ? ` and ${striker} picks up ${runsBatter} off the bat (${runsTotal} total)`
                : '';
        return `${overLabel}: No-ball from ${bowler}${batNote}.`;
    }

    if (extraType === 'bye' || extraType === 'legbye') {
        const label = extraType === 'bye' ? 'bye' : 'leg-bye';
        const plural = runsExtras === 1 ? label : `${label}s`;
        return `${overLabel}: ${bowler} to ${striker}, ${runsExtras} ${plural} taken.`;
    }

    if (runsBatter === 6) {
        return `${overLabel}: SIX! ${striker} launches ${bowler} cleanly over the rope for maximum runs.`;
    }

    if (runsBatter === 4) {
        return `${overLabel}: FOUR! ${striker} finds the boundary off ${bowler}.`;
    }

    if (runsBatter === 0) {
        return `${overLabel}: Dot ball — ${bowler} keeps ${striker} quiet with no run.`;
    }

    return `${overLabel}: ${bowler} to ${striker}, ${runsBatter} run${runsBatter === 1 ? '' : 's'} added to the total.`;
}

const COMMENTARY_SYSTEM_PROMPT = `You are a crisp TV cricket commentator writing live ball-by-ball commentary.
Write EXACTLY ONE energetic sentence (maximum 25 words, single line, no newlines, no surrounding quotes, no emojis).
CRITICAL GROUNDING RULES:
- Use ONLY the facts present in the provided ball JSON (over, bowler, striker, nonStriker, runsBatter, runsExtras, runsTotal, extraType, isWicket, wicketType, dismissedBatter).
- NEVER invent fielder names, shot zones, bowling speeds, scores, partnerships, or match outcomes not in the JSON.
- Match the exact outcome (wicket, 6, 4, wide, no-ball, bye/leg-bye, dot, or runs).`;

async function generateCommentaryLine(
    ball: BallRecord,
    source: BallRecordedEvent['source'],
    useLlm: boolean
): Promise<{ text: string; source: 'llm' | 'fallback' }> {
    if (!useLlm || !isLlmConfigured()) {
        return { text: buildFallbackCommentary(ball), source: 'fallback' };
    }

    const now = Date.now();
    if (now < llmCooldownUntil || inFlightLlm >= MAX_IN_FLIGHT_LLM) {
        return { text: buildFallbackCommentary(ball), source: 'fallback' };
    }

    if (source === 'simulator') {
        if (now - lastAutoLlmAt < AUTO_COMMENTARY_LLM_INTERVAL_MS) {
            return { text: buildFallbackCommentary(ball), source: 'fallback' };
        }
        lastAutoLlmAt = now;
    } else {
        if (now - lastAdminLlmAt < ADMIN_COMMENTARY_LLM_INTERVAL_MS) {
            return { text: buildFallbackCommentary(ball), source: 'fallback' };
        }
        lastAdminLlmAt = now;
    }

    const ballFacts = {
        innings: ball.innings,
        over: formatOverBall(ball),
        battingTeam: ball.battingTeam,
        bowlingTeam: ball.bowlingTeam,
        bowler: ball.bowler,
        striker: ball.striker,
        nonStriker: ball.nonStriker,
        runsBatter: ball.runsBatter,
        runsExtras: ball.runsExtras,
        runsTotal: ball.runsTotal,
        extraType: ball.extraType,
        isLegal: ball.isLegal,
        isWicket: ball.isWicket,
        wicketType: ball.wicketType,
        dismissedBatter: ball.dismissedBatter,
    };

    inFlightLlm += 1;
    try {
        const result = await generateText({
            systemPrompt: COMMENTARY_SYSTEM_PROMPT,
            userPrompt: `Ball data JSON:\n${JSON.stringify(ballFacts)}\n\nWrite one broadcast commentary sentence:`,
            temperature: 0.4,
            maxTokens: 120,
            timeoutMs: 5000,
            priority: 'background',
        });

        const sanitized = sanitizeSingleLine(result.text);
        if (!sanitized) {
            return { text: buildFallbackCommentary(ball), source: 'fallback' };
        }

        return { text: sanitized, source: 'llm' };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('(429)') || message.toLowerCase().includes('rate limit')) {
            llmCooldownUntil = Date.now() + LLM_COOLDOWN_MS;
            console.warn(
                `[Commentary] LLM rate-limited; using fallback for ${LLM_COOLDOWN_MS / 1000}s`
            );
        } else {
            console.error(
                `[Commentary] LLM generation failed for seq=${ball.seq}, using fallback:`,
                message
            );
        }
        return { text: buildFallbackCommentary(ball), source: 'fallback' };
    } finally {
        inFlightLlm = Math.max(0, inFlightLlm - 1);
    }
}

async function handleBallRecorded(event: BallRecordedEvent): Promise<void> {
    const { matchId, ball, source } = event;

    if (source === 'admin') {
        markMatchActive(matchId);
    }

    const useLlm = source === 'admin' || (await hasActiveAudience(matchId));
    const { text: commentary } = await generateCommentaryLine(ball, source, useLlm);

    await pool.query(
        `UPDATE balls
        SET commentary = $3
        WHERE match_id = $1 AND seq = $2`,
        [matchId, ball.seq, commentary]
    );

    await publishMatchEvent(matchId, {
        type: 'commentary',
        matchId,
        seq: ball.seq,
        commentary,
    });
}

export function initBallCommentary(): void {
    if (commentaryUnsubscribe) return;

    commentaryUnsubscribe = cricketEvents.on('ball_recorded', (event) => {
        // Strictly fire-and-forget so commentary never delays other listeners or HTTP responses
        void handleBallRecorded(event).catch((err) => {
            console.error(
                `[Commentary] Failed persisting/broadcasting commentary for ${event.matchId} seq=${event.ball.seq}:`,
                err
            );
        });
    });

    console.log('[Commentary] Non-blocking AI commentary listener attached to ball_recorded');
}

export function shutdownBallCommentary(): void {
    if (commentaryUnsubscribe) {
        commentaryUnsubscribe();
        commentaryUnsubscribe = null;
    }
}