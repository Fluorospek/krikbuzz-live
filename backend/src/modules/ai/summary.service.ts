import { z } from 'zod';
import { pool } from '../../db/pool';
import { cricketEvents, InningsCompletedEvent } from '../cricket/cricket.events';
import { InningsScoreboard } from '../cricket/cricket.types';
import { getMatchMeta, getMatchScoreboard } from '../cricket/match.service';
import { publishMatchEvent } from '../realtime/realtime.bridge';
import { generateJson, isLlmConfigured } from './llm.client';

interface InningsSummaryRow {
    id: string;
    match_id: string;
    cycle_number: number;
    innings: 1 | 2;
    summary: string;
    highlights: unknown;
    created_at: Date;
}

export interface InningsSummaryRecord {
    id: string;
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    summary: string;
    highlights: string[];
    createdAt: string;
}

const llmInningsSummarySchema = z.object({
    summary: z.string().trim().min(10).max(400),
    highlights: z
        .array(z.string().trim().min(5).max(200))
        .length(3, 'Must return exactly 3 highlights'),
});

let summaryUnsubscribe: (() => void) | null = null;

function mapSummaryRow(row: InningsSummaryRow): InningsSummaryRecord {
    const highlights = Array.isArray(row.highlights)
        ? row.highlights.map((item) => String(item))
        : [];

    return {
        id: String(row.id),
        matchId: row.match_id,
        cycleNumber: row.cycle_number,
        innings: row.innings,
        summary: row.summary,
        highlights,
        createdAt: row.created_at.toISOString(),
    };
}

function getBestOver(overRuns: Record<number, number>): {
    over: number;
    runs: number;
} | null {
    let best: { over: number; runs: number } | null = null;
    for (const [overKey, runs] of Object.entries(overRuns)) {
        const over = Number(overKey);
        if (!best || runs > best.runs) {
            best = { over, runs };
        }
    }
    return best;
}

function buildFallbackSummary(
    event: InningsCompletedEvent,
    inn: InningsScoreboard
): { summary: string; highlights: [string, string, string] } {
    const topBatter = [...inn.batters].sort(
        (a, b) => b.runs - a.runs || a.balls - b.balls
    )[0];
    const topBowler = [...inn.bowlers].sort(
        (a, b) =>
            b.wickets - a.wickets ||
            a.runsConceded - b.runsConceded ||
            b.legalBalls - a.legalBalls
    )[0];
    const bestOver = getBestOver(inn.overRuns);
    const totalFours = inn.batters.reduce((sum, b) => sum + b.fours, 0);
    const totalSixes = inn.batters.reduce((sum, b) => sum + b.sixes, 0);

    const endingNote =
        event.innings === 1 && event.targetRuns !== null
            ? `setting a target of ${event.targetRuns} runs.`
            : event.resultText
                ? `— ${event.resultText}.`
                : 'to close out the innings.';

    const summary = `${inn.battingTeam} finished Innings ${inn.innings} on ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}), ${endingNote}`;

    const h1 = topBatter
        ? `Top scorer: ${topBatter.name} made ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours} fours, ${topBatter.sixes} sixes).`
        : `${inn.battingTeam} scored ${inn.runs} runs at a run rate of ${inn.runRate}.`;

    const h2 = topBowler
        ? `Leading bowler: ${topBowler.name} returned ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.overs} overs (Econ ${topBowler.economy}).`
        : `${inn.bowlingTeam} claimed ${inn.wickets} wickets in ${inn.overs} overs.`;

    const h3 = bestOver
        ? `Biggest over: Over ${bestOver.over} yielded ${bestOver.runs} runs; innings featured ${totalFours} fours, ${totalSixes} sixes, and ${inn.extras.total} extras.`
        : `Boundary & extras count: ${totalFours} fours, ${totalSixes} sixes, and ${inn.extras.total} extras.`;

    return { summary, highlights: [h1, h2, h3] };
}

const SUMMARY_SYSTEM_PROMPT = `You are a cricket broadcast analyst writing an end-of-innings recap.
Return ONLY a valid JSON object matching:
{"summary": "1-2 concise sentences summarizing the innings", "highlights": ["highlight 1", "highlight 2", "highlight 3"]}

STRICT GROUNDING RULES:
- Return EXACTLY 3 highlights in the "highlights" array.
- Use ONLY numbers, player names, teams, and facts present in the provided INNINGS_DATA_JSON.
- NEVER invent statistics, shots, partnerships, or external facts not in the JSON.`;

async function generateSummaryContent(
    event: InningsCompletedEvent,
    inn: InningsScoreboard
): Promise<{ summary: string; highlights: string[] }> {
    const fallback = buildFallbackSummary(event, inn);
    if (!isLlmConfigured()) {
        return fallback;
    }

    const topBatters = [...inn.batters]
        .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
        .slice(0, 4);
    const topBowlers = [...inn.bowlers]
        .sort(
            (a, b) =>
                b.wickets - a.wickets ||
                a.runsConceded - b.runsConceded ||
                b.legalBalls - a.legalBalls
        )
        .slice(0, 4);

    const inningsData = {
        innings: inn.innings,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        score: `${inn.runs}/${inn.wickets}`,
        runs: inn.runs,
        wickets: inn.wickets,
        overs: inn.overs,
        runRate: inn.runRate,
        targetSet: event.innings === 1 ? event.targetRuns : null,
        targetChased: event.innings === 2 ? event.targetRuns : null,
        resultText: event.resultText,
        extras: inn.extras,
        totalFours: inn.batters.reduce((sum, b) => sum + b.fours, 0),
        totalSixes: inn.batters.reduce((sum, b) => sum + b.sixes, 0),
        highestScoringOver: getBestOver(inn.overRuns),
        topBatters,
        topBowlers,
        fallOfWickets: inn.fallOfWickets,
    };

    try {
        const result = await generateJson(
            {
                systemPrompt: SUMMARY_SYSTEM_PROMPT,
                userPrompt: `INNINGS_DATA_JSON:\n${JSON.stringify(inningsData)}\n\nGenerate the innings summary and exactly 3 highlights:`,
                temperature: 0.3,
                maxTokens: 320,
                timeoutMs: 6000,
            },
            llmInningsSummarySchema
        );

        return result.data;
    } catch (err) {
        console.error(
            `[InningsSummary] LLM generation failed for ${event.matchId} C${event.cycleNumber} Inn${event.innings}, using fallback:`,
            err
        );
        return fallback;
    }
}

export async function generateAndSaveInningsSummary(
    event: InningsCompletedEvent
): Promise<InningsSummaryRecord> {
    const scoreboard = await getMatchScoreboard(event.matchId);
    const inn =
        event.innings === 1
            ? scoreboard.innings1
            : scoreboard.innings2 ?? scoreboard.activeInnings;

    const { summary, highlights } = await generateSummaryContent(event, inn);

    const upsertRes = await pool.query<InningsSummaryRow>(
        `INSERT INTO innings_summaries (
            match_id, cycle_number, innings, summary, highlights
        )
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (match_id, cycle_number, innings)
        DO UPDATE SET
            summary = EXCLUDED.summary,
            highlights = EXCLUDED.highlights
        RETURNING *`,
        [
            event.matchId,
            event.cycleNumber,
            event.innings,
            summary,
            JSON.stringify(highlights),
        ]
    );

    const record = mapSummaryRow(upsertRes.rows[0]);

    await publishMatchEvent(event.matchId, {
        type: 'innings_summary',
        matchId: record.matchId,
        cycleNumber: record.cycleNumber,
        innings: record.innings,
        summary: record.summary,
        highlights: record.highlights,
    });

    console.log(
        `[InningsSummary] Saved & broadcast summary for ${record.matchId} C${record.cycleNumber} Inn${record.innings}`
    );

    return record;
}

export async function listInningsSummaries(
    matchId: string,
    cycleNumber?: number
): Promise<{ cycleNumber: number; summaries: InningsSummaryRecord[] }> {
    const match = await getMatchMeta(matchId);
    const targetCycle = cycleNumber ?? match.cycleNumber;

    const res = await pool.query<InningsSummaryRow>(
        `SELECT *
        FROM innings_summaries
        WHERE match_id = $1 AND cycle_number = $2
        ORDER BY innings ASC`,
        [matchId, targetCycle]
    );

    return {
        cycleNumber: targetCycle,
        summaries: res.rows.map(mapSummaryRow),
    };
}

export function initInningsSummary(): void {
    if (summaryUnsubscribe) return;

    summaryUnsubscribe = cricketEvents.on('innings_completed', (event) => {
        // Strictly async so innings summary generation never blocks recordBall()
        void generateAndSaveInningsSummary(event).catch((err) => {
            console.error(
                `[InningsSummary] Unhandled error generating summary for ${event.matchId} Inn${event.innings}:`,
                err
            );
        });
    });

    console.log('[InningsSummary] Async AI innings summary listener attached to innings_completed');
}

export function shutdownInningsSummary(): void {
    if (summaryUnsubscribe) {
        summaryUnsubscribe();
        summaryUnsubscribe = null;
    }
}