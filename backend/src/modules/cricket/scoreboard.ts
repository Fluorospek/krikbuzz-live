import {
    BallRecord,
    BatterStats,
    BowlerStats,
    ExtrasBreakdown,
    FallOfWicket,
    InningsScoreboard,
    MatchMeta,
    MatchScoreboard,
    RecentBallChip,
} from './cricket.types';

export function formatOvers(legalBalls: number): string {
    const safe = Math.max(0, legalBalls);
    return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function calcRunRate(runs: number, legalBalls: number): number {
    if (legalBalls <= 0) return 0;
    return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function formatBallChip(ball: BallRecord): RecentBallChip {
    let label = String(ball.runsBatter);

    if (ball.isWicket) {
        label = ball.runsTotal > 0 ? `W+${ball.runsTotal}` : 'W';
    } else if (ball.extraType === 'wide') {
        label = ball.runsTotal === 1 ? 'Wd' : `${ball.runsTotal}wd`;
    } else if (ball.extraType === 'noball') {
        label = ball.runsTotal === 1 ? 'Nb' : `${ball.runsTotal}nb`;
    } else if (ball.extraType === 'bye') {
        label = `${ball.runsTotal}b`;
    } else if (ball.extraType === 'legbye') {
        label = `${ball.runsTotal}lb`;
    }

    return {
        seq: ball.seq,
        overNumber: ball.overNumber,
        ballInOver: ball.ballInOver,
        label,
        runsTotal: ball.runsTotal,
        isWicket: ball.isWicket,
        isBoundary: !ball.isWicket && (ball.runsBatter === 4 || ball.runsBatter === 6),
        extraType: ball.extraType,
    };
}

function formatDismissal(ball: BallRecord): string {
    switch (ball.wicketType) {
        case 'bowled':
            return `b ${ball.bowler}`;
        case 'caught':
            return `c & b / caught off ${ball.bowler}`;
        case 'lbw':
            return `lbw b ${ball.bowler}`;
        case 'stumped':
            return `st b ${ball.bowler}`;
        case 'runout':
            return 'run out';
        default:
            return 'out';
    }
}

export function computeInningsScoreboard(
    innings: 1 | 2,
    defaultBattingTeam: string,
    defaultBowlingTeam: string,
    balls: BallRecord[]
): InningsScoreboard {
    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;

    const extras: ExtrasBreakdown = {
        wides: 0,
        noballs: 0,
        byes: 0,
        legbyes: 0,
        total: 0,
    };

    const batterMap = new Map<string, BatterStats>();
    const bowlerMap = new Map<string, BowlerStats>();
    const fallOfWickets: FallOfWicket[] = [];
    const overRuns: Record<number, number> = {};

    const getOrCreateBatter = (name: string): BatterStats => {
        let stats = batterMap.get(name);
        if (!stats) {
            stats = {
                name,
                runs: 0,
                balls: 0,
                fours: 0,
                sixes: 0,
                strikeRate: 0,
                isOut: false,
                dismissal: null,
            };
            batterMap.set(name, stats);
        }
        return stats;
    };

    const getOrCreateBowler = (name: string): BowlerStats => {
        let stats = bowlerMap.get(name);
        if (!stats) {
            stats = {
                name,
                legalBalls: 0,
                overs: '0.0',
                runsConceded: 0,
                wickets: 0,
                economy: 0,
            };
            bowlerMap.set(name, stats);
        }
        return stats;
    };

    for (const ball of balls) {
        runs += ball.runsTotal;
        overRuns[ball.overNumber] = (overRuns[ball.overNumber] ?? 0) + ball.runsTotal;

        if (ball.isLegal) {
            legalBalls += 1;
        }

        if (ball.runsExtras > 0) {
            extras.total += ball.runsExtras;
            if (ball.extraType === 'wide') extras.wides += ball.runsExtras;
            else if (ball.extraType === 'noball') extras.noballs += ball.runsExtras;
            else if (ball.extraType === 'bye') extras.byes += ball.runsExtras;
            else if (ball.extraType === 'legbye') extras.legbyes += ball.runsExtras;
        }

        const striker = getOrCreateBatter(ball.striker);
        getOrCreateBatter(ball.nonStriker);

        if (ball.extraType !== 'wide') {
            striker.balls += 1;
        }
        striker.runs += ball.runsBatter;
        if (ball.runsBatter === 4) striker.fours += 1;
        if (ball.runsBatter === 6) striker.sixes += 1;

        const bowler = getOrCreateBowler(ball.bowler);
        if (ball.isLegal) {
            bowler.legalBalls += 1;
        }
        const bowlerExtras =
            ball.extraType === 'wide' || ball.extraType === 'noball' ? ball.runsExtras : 0;
        bowler.runsConceded += ball.runsBatter + bowlerExtras;

        if (ball.isWicket) {
            wickets += 1;
            const outName = ball.dismissedBatter ?? ball.striker;
            const dismissed = getOrCreateBatter(outName);
            dismissed.isOut = true;
            dismissed.dismissal = formatDismissal(ball);

            if (ball.wicketType !== 'runout') {
                bowler.wickets += 1;
            }

            fallOfWickets.push({
                wicketNumber: wickets,
                score: runs,
                overs: formatOvers(legalBalls),
                batter: outName,
                overNumber: ball.overNumber,
            });
        }
    }

    const batters = Array.from(batterMap.values()).map((b) => ({
        ...b,
        strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(2)) : 0,
    }));

    const bowlers = Array.from(bowlerMap.values()).map((bw) => ({
        ...bw,
        overs: formatOvers(bw.legalBalls),
        economy: calcRunRate(bw.runsConceded, bw.legalBalls),
    }));

    const lastBall = balls[balls.length - 1];
    const battingTeam = lastBall?.battingTeam ?? defaultBattingTeam;
    const bowlingTeam = lastBall?.bowlingTeam ?? defaultBowlingTeam;

    return {
        innings,
        battingTeam,
        bowlingTeam,
        runs,
        wickets,
        legalBalls,
        overs: formatOvers(legalBalls),
        runRate: calcRunRate(runs, legalBalls),
        extras,
        striker: lastBall?.striker ?? null,
        nonStriker: lastBall?.nonStriker ?? null,
        bowler: lastBall?.bowler ?? null,
        batters,
        bowlers,
        fallOfWickets,
        overRuns,
        recentBalls: balls.slice(-12).map(formatBallChip),
    };
}

export function computeMatchScoreboard(
    match: MatchMeta,
    cycleBalls: BallRecord[]
): MatchScoreboard {
    const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
    const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

    const inn1Batting =
        inn1Balls[0]?.battingTeam ??
        (match.currentInnings === 1 ? match.battingTeam : match.bowlingTeam);
    const inn1Bowling = inn1Batting === match.teamA ? match.teamB : match.teamA;

    const innings1 = computeInningsScoreboard(1, inn1Batting, inn1Bowling, inn1Balls);

    const hasInnings2 = match.currentInnings === 2 || inn2Balls.length > 0;
    const innings2 = hasInnings2
        ? computeInningsScoreboard(2, inn1Bowling, inn1Batting, inn2Balls)
        : null;

    const activeInnings = match.currentInnings === 2 && innings2 ? innings2 : innings1;
    const targetRuns = match.targetRuns ?? (hasInnings2 ? innings1.runs + 1 : null);

    let requiredRuns: number | null = null;
    let remainingBalls: number | null = null;
    let requiredRunRate: number | null = null;

    if (match.currentInnings === 2 && targetRuns !== null && innings2) {
        requiredRuns = Math.max(0, targetRuns - innings2.runs);
        remainingBalls = Math.max(0, match.oversLimit * 6 - innings2.legalBalls);
        requiredRunRate =
            requiredRuns === 0
                ? 0
                : remainingBalls > 0
                    ? calcRunRate(requiredRuns, remainingBalls)
                    : null;
    }

    const activeBalls = match.currentInnings === 2 ? inn2Balls : inn1Balls;
    const highestStartedOver = activeBalls.reduce(
        (max, b) => (b.overNumber > max ? b.overNumber : max),
        0
    );

    let nextPredictableOver: { innings: 1 | 2; over: number } | null = null;
    if (match.status === 'live') {
        if (highestStartedOver === 0) {
            nextPredictableOver = { innings: match.currentInnings, over: 1 };
        } else if (highestStartedOver < match.oversLimit) {
            nextPredictableOver = {
                innings: match.currentInnings,
                over: highestStartedOver + 1,
            };
        } else if (match.currentInnings === 1) {
            nextPredictableOver = { innings: 2, over: 1 };
        }
    }

    return {
        match,
        innings1,
        innings2,
        activeInnings,
        targetRuns,
        requiredRuns,
        remainingBalls,
        requiredRunRate,
        currentOver: highestStartedOver,
        nextPredictableOver,
    };
}