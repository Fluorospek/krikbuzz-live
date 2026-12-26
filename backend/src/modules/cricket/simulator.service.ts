import crypto from 'crypto';
import { redis } from '../../db/redis';
import { env } from '../../config/env';
import { AppError } from '../../utils/errors';
import { getDemoReplay } from './cricsheet.loader';
import { ExtraType, WicketType } from './cricket.types';
import {
    DeliveryPayload,
    getInningsBallCount,
    getMatchScoreboard,
    recordBall,
    RecordBallResult,
    resetMatchCycle,
} from './match.service';
import { SimulateBallInput } from './match.schema';

const DEMO_MATCH_ID = 'demo';
const DEMO_TICK_LOCK_KEY = 'krikbuzz:sim:demo:tick';

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
`;

let timer: NodeJS.Timeout | null = null;
let running = false;

async function acquireTickLease(ttlMs: number): Promise<string | null> {
    const token = crypto.randomUUID();
    const result = await redis.set(DEMO_TICK_LOCK_KEY, token, 'PX', ttlMs, 'NX');
    return result === 'OK' ? token : null;
}

async function releaseTickLease(token: string): Promise<void> {
    try {
        await redis.eval(RELEASE_LOCK_LUA, 1, DEMO_TICK_LOCK_KEY, token);
    } catch (err) {
        console.error('[Simulator] Failed to release Redis lock:', err);
    }
}

function hasCustomSimulationFields(input: SimulateBallInput): boolean {
    return (
        input.runs !== undefined ||
        input.runsBatter !== undefined ||
        input.runsExtras !== undefined ||
        input.extraType !== undefined ||
        input.wicket !== undefined ||
        input.isWicket !== undefined ||
        input.wicketType !== undefined ||
        input.dismissedBatter !== undefined ||
        input.striker !== undefined ||
        input.nonStriker !== undefined ||
        input.bowler !== undefined
    );
}

/**
 * Advances the demo match by one Cricsheet replay delivery (or loops to a new cycle
 * once the completion pause has elapsed).
 */
export async function stepDemoReplay(
    source: 'simulator' | 'admin'
): Promise<RecordBallResult | null> {
    const replay = getDemoReplay();
    let board = await getMatchScoreboard(DEMO_MATCH_ID);

    if (board.match.status === 'completed') {
        if (source === 'simulator' && board.match.updatedAt) {
            const elapsedMs = Date.now() - new Date(board.match.updatedAt).getTime();
            if (elapsedMs < env.SIMULATOR_RESET_PAUSE_MS) {
                return null;
            }
        }

        await resetMatchCycle(DEMO_MATCH_ID, replay.battingFirst, replay.bowlingFirst);
        board = await getMatchScoreboard(DEMO_MATCH_ID);
    }

    const inningsDeliveries = replay.deliveries.filter(
        (d) => d.innings === board.match.currentInnings
    );
    const sourceDeliveries =
        inningsDeliveries.length > 0 ? inningsDeliveries : replay.deliveries;

    if (sourceDeliveries.length === 0) {
        throw new AppError(500, 'Demo replay contains no deliveries');
    }

    const innBallCount = await getInningsBallCount(
        DEMO_MATCH_ID,
        board.match.cycleNumber,
        board.match.currentInnings
    );

    const nextDelivery = sourceDeliveries[innBallCount % sourceDeliveries.length];
    const active = board.activeInnings;

    // Always derive overNumber & ballInOver from live legalBalls so custom /simulate
    // deliveries and Cricsheet replay ticks stay strictly aligned
    const completedOvers = Math.floor(active.legalBalls / 6);
    const legalInCurrentOver = active.legalBalls % 6;
    const overNumber = completedOvers + 1;
    const ballInOver = nextDelivery.isLegal
        ? legalInCurrentOver + 1
        : legalInCurrentOver;

    const payload: DeliveryPayload = {
        innings: board.match.currentInnings,
        overNumber,
        ballInOver,
        battingTeam: active.battingTeam,
        bowlingTeam: active.bowlingTeam,
        striker: nextDelivery.striker,
        nonStriker: nextDelivery.nonStriker,
        bowler: nextDelivery.bowler,
        runsBatter: nextDelivery.runsBatter,
        runsExtras: nextDelivery.runsExtras,
        extraType: nextDelivery.extraType,
        isLegal: nextDelivery.isLegal,
        isWicket: nextDelivery.isWicket,
        wicketType: nextDelivery.wicketType,
        dismissedBatter: nextDelivery.dismissedBatter,
    };

    return recordBall(DEMO_MATCH_ID, payload, { source });
}

/**
 * Builds a valid custom delivery from current live match state for admin /simulate calls.
 */
async function recordCustomAdminDelivery(
    matchId: string,
    input: SimulateBallInput
): Promise<RecordBallResult> {
    let board = await getMatchScoreboard(matchId);

    // If demo match just finished, loop it cleanly so admin testing never dead-ends
    if (board.match.status === 'completed' && matchId === DEMO_MATCH_ID) {
        const replay = getDemoReplay();
        await resetMatchCycle(DEMO_MATCH_ID, replay.battingFirst, replay.bowlingFirst);
        board = await getMatchScoreboard(matchId);
    }

    if (board.match.status === 'completed') {
        throw new AppError(409, `Match "${matchId}" is already completed`);
    }

    const active = board.activeInnings;
    const extraType: ExtraType | null = input.extraType ?? null;
    const isLegal = extraType !== 'wide' && extraType !== 'noball';

    const completedOvers = Math.floor(active.legalBalls / 6);
    const legalInCurrentOver = active.legalBalls % 6;

    const overNumber = completedOvers + 1;
    const ballInOver = isLegal ? legalInCurrentOver + 1 : legalInCurrentOver;

    const runsBatter =
        extraType === 'wide' ? 0 : (input.runsBatter ?? input.runs ?? 0);

    let runsExtras = input.runsExtras ?? 0;
    if ((extraType === 'wide' || extraType === 'noball') && runsExtras === 0) {
        runsExtras = 1;
    }
    if (extraType === null) {
        runsExtras = 0;
    }

    const isWicket = Boolean(input.isWicket ?? input.wicket ?? false);
    const wicketType: WicketType | null = isWicket
        ? (input.wicketType ?? 'caught')
        : null;

    const striker =
        input.striker ?? active.striker ?? `${active.battingTeam} Batter 1`;
    const nonStriker =
        input.nonStriker ?? active.nonStriker ?? `${active.battingTeam} Batter 2`;
    const bowler =
        input.bowler ?? active.bowler ?? `${active.bowlingTeam} Bowler 1`;
    const dismissedBatter = isWicket ? (input.dismissedBatter ?? striker) : null;

    const payload: DeliveryPayload = {
        innings: board.match.currentInnings,
        overNumber,
        ballInOver,
        battingTeam: active.battingTeam,
        bowlingTeam: active.bowlingTeam,
        striker,
        nonStriker,
        bowler,
        runsBatter,
        runsExtras,
        extraType,
        isLegal,
        isWicket,
        wicketType,
        dismissedBatter,
    };

    return recordBall(matchId, payload, { source: 'admin' });
}

export async function simulateAdminDelivery(
    matchId: string,
    input: SimulateBallInput
): Promise<RecordBallResult> {
    if (matchId === DEMO_MATCH_ID && !hasCustomSimulationFields(input)) {
        const result = await stepDemoReplay('admin');
        if (!result) {
            throw new AppError(500, 'Unable to advance demo match');
        }
        return result;
    }

    return recordCustomAdminDelivery(matchId, input);
}

async function runDemoTick(): Promise<void> {
    // Hold the lease slightly shorter than the tick interval so only 1 replica ticks per window
    const leaseTtlMs = Math.max(500, env.SIMULATOR_INTERVAL_MS - 200);
    const leaseToken = await acquireTickLease(leaseTtlMs);

    if (!leaseToken) {
        return; // Another replica owns this tick window
    }

    try {
        await stepDemoReplay('simulator');
    } catch (err) {
        console.error('[Simulator] Demo tick failed:', err);
        await releaseTickLease(leaseToken);
    }
}

function scheduleNextTick(): void {
    if (!running) return;

    timer = setTimeout(async () => {
        try {
            await runDemoTick();
        } finally {
            scheduleNextTick();
        }
    }, env.SIMULATOR_INTERVAL_MS);
}

export function startDemoSimulator(): void {
    if (env.SIMULATOR_ENABLED !== 'true') {
        console.log('[Simulator] Disabled via SIMULATOR_ENABLED=false');
        return;
    }
    if (running) return;

    running = true;
    console.log(
        `[Simulator] Started Redis-locked demo loop (interval=${env.SIMULATOR_INTERVAL_MS}ms, resetPause=${env.SIMULATOR_RESET_PAUSE_MS}ms)`
    );

    // Fire an initial tick quickly on boot so a fresh deploy is immediately live
    void runDemoTick().finally(() => {
        scheduleNextTick();
    });
}

export function stopDemoSimulator(): void {
    running = false;
    if (timer) {
        clearTimeout(timer);
        timer = null;
        console.log('[Simulator] Stopped demo loop');
    }
}