import { pool } from '../../db/pool';
import { AppError } from '../../utils/errors';
import { cricketEvents, OverCompletedEvent } from '../cricket/cricket.events';
import { getMatchMeta } from '../cricket/match.service';
import { publishMatchEvent } from '../realtime/realtime.bridge';
import { LeaderboardEntry, PredictionBucket } from '../realtime/ws.types';
import { CreatePredictionInput } from './predictions.schema';

interface MatchLockRow {
    id: string;
    overs_limit: number;
    status: 'upcoming' | 'live' | 'completed';
    cycle_number: number;
    current_innings: 1 | 2;
}

interface PredictionRow {
    id: string;
    match_id: string;
    cycle_number: number;
    user_id: string;
    innings: 1 | 2;
    over_number: number;
    bucket: PredictionBucket;
    points_awarded: number | null;
    scored_at: Date | null;
    created_at: Date;
}

interface LeaderboardRow {
    user_id: string;
    name: string;
    points: number;
    exact_calls: number;
    adjacent_calls: number;
    scored_predictions: number;
    total_predictions: number;
}

export interface PredictionRecord {
    id: string;
    matchId: string;
    cycleNumber: number;
    userId: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
    pointsAwarded: number | null;
    scoredAt: string | null;
    createdAt: string;
}

export interface LeaderboardResponse {
    matchId: string;
    cycleNumber: number;
    leaderboard: LeaderboardEntry[];
    myPredictions: PredictionRecord[];
}

const BUCKET_INDEX: Record<PredictionBucket, number> = {
    '0-5': 0,
    '6-10': 1,
    '11+': 2,
};

let scoringUnsubscribe: (() => void) | null = null;

export function getBucketForRuns(runs: number): PredictionBucket {
    if (runs <= 5) return '0-5';
    if (runs <= 10) return '6-10';
    return '11+';
}

export function calculatePredictionPoints(
    predicted: PredictionBucket,
    actual: PredictionBucket
): 0 | 3 | 10 {
    const distance = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actual]);
    if (distance === 0) return 10;
    if (distance === 1) return 3;
    return 0;
}

function mapPredictionRow(row: PredictionRow): PredictionRecord {
    return {
        id: String(row.id),
        matchId: row.match_id,
        cycleNumber: row.cycle_number,
        userId: row.user_id,
        innings: row.innings,
        over: row.over_number,
        bucket: row.bucket,
        pointsAwarded: row.points_awarded,
        scoredAt: row.scored_at ? row.scored_at.toISOString() : null,
        createdAt: row.created_at.toISOString(),
    };
}

export async function createPrediction(
    matchId: string,
    userId: string,
    input: CreatePredictionInput
): Promise<PredictionRecord> {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // FOR SHARE allows concurrent fan predictions while strictly serializing against recordBall()
        const matchRes = await client.query<MatchLockRow>(
            `SELECT id, overs_limit, status, cycle_number, current_innings
            FROM matches
            WHERE id = $1
            FOR SHARE`,
            [matchId]
        );

        const match = matchRes.rows[0];
        if (!match) {
            throw new AppError(404, `Match "${matchId}" not found`);
        }
        if (match.status === 'completed') {
            throw new AppError(409, 'Predictions are closed because this match has ended');
        }
        if (input.over > match.overs_limit) {
            throw new AppError(
                400,
                `Over ${input.over} exceeds match overs limit (${match.overs_limit})`
            );
        }
        if (input.innings < match.current_innings) {
            throw new AppError(
                409,
                `Predictions are locked because innings ${input.innings} has already ended`
            );
        }

        // Lock as soon as ball 1 of this over (or any later over in this innings) has been bowled
        const startedRes = await client.query(
            `SELECT 1
            FROM balls
            WHERE match_id = $1
                AND cycle_number = $2
                AND innings = $3
                AND over_number >= $4
            LIMIT 1`,
            [matchId, match.cycle_number, input.innings, input.over]
        );

        if (startedRes.rowCount && startedRes.rowCount > 0) {
            throw new AppError(
                409,
                `Predictions for innings ${input.innings}, over ${input.over} are locked because the over has already started`
            );
        }

        const insertRes = await client.query<PredictionRow>(
            `INSERT INTO predictions (
                match_id, cycle_number, user_id, innings, over_number, bucket
            )
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING *`,
            [matchId, match.cycle_number, userId, input.innings, input.over, input.bucket]
        );

        await client.query('COMMIT');
        return mapPredictionRow(insertRes.rows[0]);
    } catch (err: unknown) {
        await client.query('ROLLBACK');
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
            throw new AppError(
                409,
                `You have already submitted a prediction for innings ${input.innings}, over ${input.over}`
            );
        }
        throw err;
    } finally {
        client.release();
    }
}

export async function getCycleLeaderboardEntries(
    matchId: string,
    cycleNumber: number
): Promise<LeaderboardEntry[]> {
    const res = await pool.query<LeaderboardRow>(
        `SELECT
        u.id AS user_id,
        u.name,
        COALESCE(SUM(p.points_awarded), 0)::int AS points,
        COUNT(*) FILTER (WHERE p.points_awarded = 10)::int AS exact_calls,
        COUNT(*) FILTER (WHERE p.points_awarded = 3)::int AS adjacent_calls,
        COUNT(*) FILTER (WHERE p.scored_at IS NOT NULL)::int AS scored_predictions,
        COUNT(*)::int AS total_predictions
        FROM predictions p
        JOIN users u ON u.id = p.user_id
        WHERE p.match_id = $1 AND p.cycle_number = $2
        GROUP BY u.id, u.name
        ORDER BY
        points DESC,
        exact_calls DESC,
        adjacent_calls DESC,
        MIN(p.created_at) ASC,
        u.name ASC
        LIMIT 100`,
        [matchId, cycleNumber]
    );

    return res.rows.map((row, idx) => ({
        rank: idx + 1,
        userId: row.user_id,
        name: row.name,
        points: row.points,
        exactCalls: row.exact_calls,
        adjacentCalls: row.adjacent_calls,
        scoredPredictions: row.scored_predictions,
        totalPredictions: row.total_predictions,
    }));
}

export async function getUserPredictions(
    matchId: string,
    userId: string,
    cycleNumber?: number
): Promise<PredictionRecord[]> {
    const activeCycle = cycleNumber ?? (await getMatchMeta(matchId)).cycleNumber;

    const res = await pool.query<PredictionRow>(
        `SELECT *
        FROM predictions
        WHERE match_id = $1
        AND cycle_number = $2
        AND user_id = $3
        ORDER BY innings ASC, over_number ASC`,
        [matchId, activeCycle, userId]
    );

    return res.rows.map(mapPredictionRow);
}

export async function getLeaderboard(
    matchId: string,
    userId?: string
): Promise<LeaderboardResponse> {
    const match = await getMatchMeta(matchId);

    const [leaderboard, myPredictions] = await Promise.all([
        getCycleLeaderboardEntries(matchId, match.cycleNumber),
        userId
            ? getUserPredictions(matchId, userId, match.cycleNumber)
            : Promise.resolve([]),
    ]);

    return {
        matchId,
        cycleNumber: match.cycleNumber,
        leaderboard,
        myPredictions,
    };
}

export async function scorePredictionsForOver(
    event: OverCompletedEvent
): Promise<{ actualBucket: PredictionBucket; scoredCount: number }> {
    const actualBucket = getBucketForRuns(event.runsInOver);

    // Idempotent single-query scoring: exact = 10, adjacent = 3, opposite = 0
    const updateRes = await pool.query<{ id: string }>(
        `UPDATE predictions
        SET points_awarded = CASE
            WHEN bucket = $5 THEN 10
            WHEN (bucket = '6-10' AND $5 IN ('0-5', '11+'))
                OR ($5 = '6-10' AND bucket IN ('0-5', '11+')) THEN 3
            ELSE 0
            END,
            scored_at = NOW()
        WHERE match_id = $1
        AND cycle_number = $2
        AND innings = $3
        AND over_number = $4
        AND scored_at IS NULL
        RETURNING id`,
        [
            event.matchId,
            event.cycleNumber,
            event.innings,
            event.overNumber,
            actualBucket,
        ]
    );

    const scoredCount = updateRes.rowCount ?? 0;
    const leaderboard = await getCycleLeaderboardEntries(
        event.matchId,
        event.cycleNumber
    );

    await publishMatchEvent(event.matchId, {
        type: 'leaderboard',
        matchId: event.matchId,
        cycleNumber: event.cycleNumber,
        innings: event.innings,
        overNumber: event.overNumber,
        runsInOver: event.runsInOver,
        actualBucket,
        scoredCount,
        leaderboard,
    });

    if (scoredCount > 0) {
        console.log(
            `[Predictions] Scored ${scoredCount} prediction(s) for ${event.matchId} C${event.cycleNumber} Inn${event.innings} Ov${event.overNumber} (${event.runsInOver} runs -> ${actualBucket})`
        );
    }

    return { actualBucket, scoredCount };
}

export function initPredictionScoring(): void {
    if (scoringUnsubscribe) return;

    scoringUnsubscribe = cricketEvents.on('over_completed', async (event) => {
        await scorePredictionsForOver(event);
    });

    console.log('[Predictions] Auto-scoring listener attached to over_completed');
}

export function shutdownPredictionScoring(): void {
    if (scoringUnsubscribe) {
        scoringUnsubscribe();
        scoringUnsubscribe = null;
    }
}