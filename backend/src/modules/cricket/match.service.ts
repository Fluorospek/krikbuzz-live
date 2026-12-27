import { pool } from '../../db/pool';
import { AppError } from '../../utils/errors';
import {
    BallRecord,
    ExtraType,
    MatchMeta,
    MatchScoreboard,
    MatchStatus,
    WicketType,
} from './cricket.types';
import { computeMatchScoreboard, formatOvers } from './scoreboard';
import {
    cricketEvents,
    DeliverySource,
    InningsCompletedEvent,
    OverCompletedEvent,
} from './cricket.events';

interface MatchRow {
    id: string;
    title: string;
    team_a: string;
    team_b: string;
    overs_limit: number;
    status: MatchStatus;
    cycle_number: number;
    current_innings: 1 | 2;
    batting_team: string;
    bowling_team: string;
    target_runs: number | null;
    result_text: string | null;
    last_seq: number;
    updated_at: Date;
}

interface BallRow {
    seq: number;
    cycle_number: number;
    innings: 1 | 2;
    over_number: number;
    ball_in_over: number;
    batting_team: string;
    bowling_team: string;
    striker: string;
    non_striker: string;
    bowler: string;
    runs_batter: number;
    runs_extras: number;
    runs_total: number;
    extra_type: ExtraType | null;
    is_legal: boolean;
    is_wicket: boolean;
    wicket_type: WicketType | null;
    dismissed_batter: string | null;
    commentary: string | null;
    created_at: Date;
}

export interface DeliveryPayload {
    innings: 1 | 2;
    overNumber: number;
    ballInOver: number;
    battingTeam: string;
    bowlingTeam: string;
    striker: string;
    nonStriker: string;
    bowler: string;
    runsBatter: number;
    runsExtras: number;
    extraType: ExtraType | null;
    isLegal: boolean;
    isWicket: boolean;
    wicketType: WicketType | null;
    dismissedBatter: string | null;
}

export interface RecordBallOptions {
    source?: DeliverySource;
    /** Set true when a Cricsheet replay innings ends early (e.g., rain/forfeit) */
    forceEndInnings?: boolean;
}

export interface RecordBallResult {
    ball: BallRecord;
    scoreboard: MatchScoreboard;
    overCompleted: boolean;
    inningsCompleted: boolean;
    matchCompleted: boolean;
}

function mapMatchRow(row: MatchRow): MatchMeta {
    return {
        id: row.id,
        title: row.title,
        teamA: row.team_a,
        teamB: row.team_b,
        oversLimit: row.overs_limit,
        status: row.status,
        cycleNumber: row.cycle_number,
        currentInnings: row.current_innings,
        battingTeam: row.batting_team,
        bowlingTeam: row.bowling_team,
        targetRuns: row.target_runs,
        resultText: row.result_text,
        lastSeq: row.last_seq,
        updatedAt: row.updated_at.toISOString(),
    };
}

function mapBallRow(row: BallRow): BallRecord {
    return {
        seq: row.seq,
        cycleNumber: row.cycle_number,
        innings: row.innings,
        overNumber: row.over_number,
        ballInOver: row.ball_in_over,
        battingTeam: row.batting_team,
        bowlingTeam: row.bowling_team,
        striker: row.striker,
        nonStriker: row.non_striker,
        bowler: row.bowler,
        runsBatter: row.runs_batter,
        runsExtras: row.runs_extras,
        runsTotal: row.runs_total,
        extraType: row.extra_type,
        isLegal: row.is_legal,
        isWicket: row.is_wicket,
        wicketType: row.wicket_type,
        dismissedBatter: row.dismissed_batter,
        commentary: row.commentary,
        createdAt: row.created_at.toISOString(),
    };
}

function pluralize(count: number, singular: string): string {
    return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

export async function recordBall(
    matchId: string,
    delivery: DeliveryPayload,
    options: RecordBallOptions = {}
): Promise<RecordBallResult> {
    const source: DeliverySource = options.source ?? 'simulator';
    const client = await pool.connect();

    let insertedBall!: BallRecord;
    let updatedMatch!: MatchMeta;
    let scoreboard!: MatchScoreboard;
    let overCompletedEvent: OverCompletedEvent | null = null;
    let inningsCompletedEvent: InningsCompletedEvent | null = null;

    try {
        await client.query('BEGIN');

        // Lock match row to serialize seq increments and state transitions per match
        const matchRes = await client.query<MatchRow>(
            'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
            [matchId]
        );
        const matchRow = matchRes.rows[0];
        if (!matchRow) {
            throw new AppError(404, `Match "${matchId}" not found`);
        }
        if (matchRow.status === 'completed') {
            throw new AppError(409, `Match "${matchId}" is already completed`);
        }

        const nextSeq = matchRow.last_seq + 1;

        const insertRes = await client.query<BallRow>(
            `INSERT INTO balls (
                    match_id, cycle_number, seq, innings, over_number, ball_in_over,
                    batting_team, bowling_team, striker, non_striker, bowler,
                    runs_batter, runs_extras, extra_type, is_legal,
                    is_wicket, wicket_type, dismissed_batter
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
            RETURNING *`,
            [
                matchId,
                matchRow.cycle_number,
                nextSeq,
                delivery.innings,
                delivery.overNumber,
                delivery.ballInOver,
                delivery.battingTeam,
                delivery.bowlingTeam,
                delivery.striker,
                delivery.nonStriker,
                delivery.bowler,
                delivery.runsBatter,
                delivery.runsExtras,
                delivery.extraType,
                delivery.isLegal,
                delivery.isWicket,
                delivery.wicketType,
                delivery.dismissedBatter,
            ]
        );

        insertedBall = mapBallRow(insertRes.rows[0]);

        // Fetch all deliveries in the active cycle (includes just-inserted row)
        const cycleBallsRes = await client.query<BallRow>(
            `SELECT * FROM balls
            WHERE match_id = $1 AND cycle_number = $2
            ORDER BY seq ASC`,
            [matchId, matchRow.cycle_number]
        );
        const cycleBalls = cycleBallsRes.rows.map(mapBallRow);

        const activeInningsBalls = cycleBalls.filter(
            (b) => b.innings === insertedBall.innings
        );
        const overBalls = activeInningsBalls.filter(
            (b) => b.overNumber === insertedBall.overNumber
        );

        const legalBallsInOver = overBalls.filter((b) => b.isLegal).length;
        const runsInOver = overBalls.reduce((sum, b) => sum + b.runsTotal, 0);

        const innRuns = activeInningsBalls.reduce((sum, b) => sum + b.runsTotal, 0);
        const innWickets = activeInningsBalls.filter((b) => b.isWicket).length;
        const innLegalBalls = activeInningsBalls.filter((b) => b.isLegal).length;
        const maxLegalBalls = matchRow.overs_limit * 6;

        let nextStatus: MatchStatus = 'live';
        let nextInnings: 1 | 2 = matchRow.current_innings;
        let nextBattingTeam = matchRow.batting_team;
        let nextBowlingTeam = matchRow.bowling_team;
        let nextTargetRuns = matchRow.target_runs;
        let nextResultText = matchRow.result_text;

        let inningsEnded = false;
        let matchEnded = false;

        if (insertedBall.innings === 1) {
            if (
                innWickets >= 10 ||
                innLegalBalls >= maxLegalBalls ||
                options.forceEndInnings
            ) {
                inningsEnded = true;
                nextTargetRuns = innRuns + 1;
                nextInnings = 2;
                nextBattingTeam = insertedBall.bowlingTeam;
                nextBowlingTeam = insertedBall.battingTeam;
            }
        } else {
            const inn1Runs = cycleBalls
                .filter((b) => b.innings === 1)
                .reduce((sum, b) => sum + b.runsTotal, 0);
            const target = matchRow.target_runs ?? inn1Runs + 1;
            nextTargetRuns = target;

            if (innRuns >= target) {
                inningsEnded = true;
                matchEnded = true;
                nextStatus = 'completed';
                const wicketsLeft = Math.max(1, 10 - innWickets);
                nextResultText = `${insertedBall.battingTeam} won by ${pluralize(wicketsLeft, 'wicket')}`;
            } else if (
                innWickets >= 10 ||
                innLegalBalls >= maxLegalBalls ||
                options.forceEndInnings
            ) {
                inningsEnded = true;
                matchEnded = true;
                nextStatus = 'completed';
                const diff = target - 1 - innRuns;
                nextResultText =
                    diff === 0
                        ? 'Match tied'
                        : `${insertedBall.bowlingTeam} won by ${pluralize(diff, 'run')}`;
            }
        }

        const updateRes = await client.query<MatchRow>(
            `UPDATE matches
                SET last_seq = $2,
                    status = $3,
                    current_innings = $4,
                    batting_team = $5,
                    bowling_team = $6,
                    target_runs = $7,
                    result_text = $8,
                    updated_at = NOW()
                WHERE id = $1
            RETURNING *`,
            [
                matchId,
                nextSeq,
                nextStatus,
                nextInnings,
                nextBattingTeam,
                nextBowlingTeam,
                nextTargetRuns,
                nextResultText,
            ]
        );

        updatedMatch = mapMatchRow(updateRes.rows[0]);
        scoreboard = computeMatchScoreboard(updatedMatch, cycleBalls);

        // Emit over_completed on the 6th legal ball OR if the innings ends mid-over
        const reachedFullOver = insertedBall.isLegal && legalBallsInOver === 6;
        if (reachedFullOver || inningsEnded) {
            overCompletedEvent = {
                matchId,
                cycleNumber: updatedMatch.cycleNumber,
                innings: insertedBall.innings,
                overNumber: insertedBall.overNumber,
                runsInOver,
                legalBallsInOver,
            };
        }

        if (inningsEnded) {
            inningsCompletedEvent = {
                matchId,
                cycleNumber: updatedMatch.cycleNumber,
                innings: insertedBall.innings,
                battingTeam: insertedBall.battingTeam,
                bowlingTeam: insertedBall.bowlingTeam,
                runs: innRuns,
                wickets: innWickets,
                overs: formatOvers(innLegalBalls),
                targetRuns: nextTargetRuns,
                matchCompleted: matchEnded,
                resultText: nextResultText,
            };
        }

        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }

    // Emit all domain events strictly AFTER commit
    cricketEvents.emit('ball_recorded', {
        matchId,
        cycleNumber: updatedMatch.cycleNumber,
        ball: insertedBall,
        scoreboard,
        source,
    });

    if (overCompletedEvent) {
        cricketEvents.emit('over_completed', overCompletedEvent);
    }

    if (inningsCompletedEvent) {
        cricketEvents.emit('innings_completed', inningsCompletedEvent);
    }

    return {
        ball: insertedBall,
        scoreboard,
        overCompleted: overCompletedEvent !== null,
        inningsCompleted: inningsCompletedEvent !== null,
        matchCompleted: updatedMatch.status === 'completed',
    };
}

export async function resetMatchCycle(
    matchId: string,
    battingFirst: string,
    bowlingFirst: string
): Promise<MatchMeta> {
    const client = await pool.connect();
    let previousCycle = 1;
    let updatedMatch!: MatchMeta;

    try {
        await client.query('BEGIN');

        const matchRes = await client.query<MatchRow>(
            'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
            [matchId]
        );
        const matchRow = matchRes.rows[0];
        if (!matchRow) {
            throw new AppError(404, `Match "${matchId}" not found`);
        }

        previousCycle = matchRow.cycle_number;

        // Increment cycle_number while keeping last_seq strictly monotonic
        const updateRes = await client.query<MatchRow>(
            `UPDATE matches
            SET cycle_number = cycle_number + 1,
                status = 'live',
                current_innings = 1,
                batting_team = $2,
                bowling_team = $3,
                target_runs = NULL,
                result_text = NULL,
                updated_at = NOW()
            WHERE id = $1
            RETURNING *`,
            [matchId, battingFirst, bowlingFirst]
        );

        updatedMatch = mapMatchRow(updateRes.rows[0]);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }

    cricketEvents.emit('match_reset', {
        matchId,
        previousCycle,
        newCycle: updatedMatch.cycleNumber,
        match: updatedMatch,
    });

    return updatedMatch;
}

export async function getMatchMeta(matchId: string): Promise<MatchMeta> {
    const res = await pool.query<MatchRow>('SELECT * FROM matches WHERE id = $1', [
        matchId,
    ]);
    const row = res.rows[0];
    if (!row) {
        throw new AppError(404, `Match "${matchId}" not found`);
    }
    return mapMatchRow(row);
}

export interface MatchSnapshot {
    match: MatchMeta;
    cycleBalls: BallRecord[];
    scoreboard: MatchScoreboard;
}

export async function getMatchSnapshot(matchId: string): Promise<MatchSnapshot> {
    const match = await getMatchMeta(matchId);
    const ballsRes = await pool.query<BallRow>(
        `SELECT * FROM balls
        WHERE match_id = $1 AND cycle_number = $2
        ORDER BY seq ASC`,
        [matchId, match.cycleNumber]
    );
    const cycleBalls = ballsRes.rows.map(mapBallRow);

    return {
        match,
        cycleBalls,
        scoreboard: computeMatchScoreboard(match, cycleBalls),
    };
}

export async function getMatchScoreboard(matchId: string): Promise<MatchScoreboard> {
    const snapshot = await getMatchSnapshot(matchId);
    return snapshot.scoreboard;
}

export async function listMatchesWithScoreboards(): Promise<MatchScoreboard[]> {
    const matchesRes = await pool.query<MatchRow>(
        `SELECT * FROM matches
        ORDER BY CASE WHEN id = 'demo' THEN 0 ELSE 1 END, created_at DESC`
    );

    return Promise.all(
        matchesRes.rows.map(async (row) => {
            const match = mapMatchRow(row);
            const ballsRes = await pool.query<BallRow>(
                `SELECT * FROM balls
                WHERE match_id = $1 AND cycle_number = $2
                ORDER BY seq ASC`,
                [match.id, match.cycleNumber]
            );
            return computeMatchScoreboard(match, ballsRes.rows.map(mapBallRow));
        })
    );
}

export async function getBallsSince(
    matchId: string,
    sinceSeq: number
): Promise<BallRecord[]> {
    const match = await getMatchMeta(matchId);

    // If sinceSeq is 0 (fresh load), scope to the current cycle so long-running demo loops stay fast.
    // If sinceSeq is positive (reconnect catch-up), return every missed ball strictly after sinceSeq.
    const res =
        sinceSeq <= 0
            ? await pool.query<BallRow>(
                `SELECT * FROM balls
                WHERE match_id = $1 AND cycle_number = $2
                ORDER BY seq ASC`,
                [matchId, match.cycleNumber]
            )
            : await pool.query<BallRow>(
                `SELECT * FROM balls
                WHERE match_id = $1 AND seq > $2
                ORDER BY seq ASC`,
                [matchId, sinceSeq]
            );

    return res.rows.map(mapBallRow);
}

export async function getCycleBallCount(matchId: string): Promise<{
    match: MatchMeta;
    cycleBallCount: number;
}> {
    const match = await getMatchMeta(matchId);
    const res = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
        FROM balls
        WHERE match_id = $1 AND cycle_number = $2`,
        [matchId, match.cycleNumber]
    );

    return {
        match,
        cycleBallCount: Number(res.rows[0]?.count ?? 0),
    };
}

export async function getInningsBallCount(
    matchId: string,
    cycleNumber: number,
    innings: 1 | 2
): Promise<number> {
    const res = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
        FROM balls
        WHERE match_id = $1 AND cycle_number = $2 AND innings = $3`,
        [matchId, cycleNumber, innings]
    );

    return Number(res.rows[0]?.count ?? 0);
}