import {
    BallRecord,
    BatterStats,
    BowlerStats,
    ExtrasBreakdown,
    InningsScoreboard,
    MatchScoreboard,
    WicketType,
} from '../cricket/cricket.types';
import { calcRunRate, formatOvers } from '../cricket/scoreboard';
import { InningsSummaryRecord } from './summary.service';

export interface AskHistoryTurn {
    question: string;
    answer: string;
}

export interface AskCitation {
    label: string;
    value: string;
}

export interface RankedBatter extends BatterAnalytics {
    innings: 1 | 2;
    team: string;
}

export interface RankedBowler extends BowlerAnalytics {
    innings: 1 | 2;
    team: string;
}

export interface BatterAnalytics extends BatterStats {
    dotBalls: number;
    ones: number;
    twos: number;
    threes: number;
    boundaryRuns: number;
    boundaryPct: number;
}

export interface BowlerAnalytics extends BowlerStats {
    dotBalls: number;
    foursConceded: number;
    sixesConceded: number;
    wides: number;
    noballs: number;
    maidens: number;
}

export interface EnrichedFallOfWicket {
    wicketNumber: number;
    score: number;
    overs: string;
    overNumber: number;
    ballLabel: string;
    batter: string;
    bowler: string;
    wicketType: WicketType | null;
    commentary: string | null;
}

export interface OverAnalytics {
    innings: 1 | 2;
    battingTeam: string;
    bowlingTeam: string;
    over: number;
    bowlers: string[];
    runs: number;
    wickets: number;
    extras: number;
    fours: number;
    sixes: number;
    dotBalls: number;
    legalBalls: number;
    isComplete: boolean;
    isMaiden: boolean;
}

export interface PartnershipStats {
    innings: 1 | 2;
    battingTeam: string;
    wicketNumber: number | null;
    batter1: string;
    batter2: string;
    runs: number;
    balls: number;
    extras: number;
    fours: number;
    sixes: number;
    endScore: number;
    endOvers: string;
    dismissedBatter: string | null;
    isUnbroken: boolean;
}

export interface PhaseStats {
    phase: 'powerplay' | 'middle' | 'death';
    startOver: number;
    endOver: number;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    fours: number;
    sixes: number;
    dotBalls: number;
}

export interface InningsLeaders {
    topScorers: RankedBatter[];
    topWicketTakers: RankedBowler[];
    bestEconomyBowlers: RankedBowler[];
    economyQualification: string;
    mostSixes: RankedBatter[];
    mostFours: RankedBatter[];
    highestScoringOvers: OverAnalytics[];
    mostEconomicalOvers: OverAnalytics[];
    highestPartnership: PartnershipStats | null;
}

export interface InningsAnalytics {
    innings: 1 | 2;
    battingTeam: string;
    bowlingTeam: string;
    score: string;
    runs: number;
    wickets: number;
    overs: string;
    legalBalls: number;
    runRate: number;
    extras: ExtrasBreakdown;
    currentStriker: string | null;
    currentNonStriker: string | null;
    currentBowler: string | null;
    totalFours: number;
    totalSixes: number;
    totalDotBalls: number;
    batters: BatterAnalytics[];
    bowlers: BowlerAnalytics[];
    fallOfWickets: EnrichedFallOfWicket[];
    overRuns: Record<number, number>;
    overSummaries: OverAnalytics[];
    partnerships: PartnershipStats[];
    currentPartnership: PartnershipStats | null;
    phases: PhaseStats[];
    leaders: InningsLeaders;
}

export interface HeadToHeadMatchup {
    innings: 1 | 2;
    batter: string;
    bowler: string;
    runs: number;
    balls: number;
    dotBalls: number;
    fours: number;
    sixes: number;
    dismissals: number;
    strikeRate: number;
}

export interface CompactDelivery {
    seq: number;
    innings: 1 | 2;
    overNumber: number;
    ballLabel: string;
    battingTeam: string;
    bowlingTeam: string;
    bowler: string;
    striker: string;
    nonStriker: string;
    runsBatter: number;
    runsExtras: number;
    runsTotal: number;
    extraType: BallRecord['extraType'];
    isLegal: boolean;
    isWicket: boolean;
    wicketType: WicketType | null;
    dismissedBatter: string | null;
    commentary: string | null;
}

export interface MatchAnalytics {
    match: {
        id: string;
        title: string;
        teamA: string;
        teamB: string;
        status: MatchScoreboard['match']['status'];
        cycleNumber: number;
        lastSeq: number;
        oversLimit: number;
        currentInnings: 1 | 2;
        battingTeam: string;
        bowlingTeam: string;
        currentScore: string;
        currentOvers: string;
        currentRunRate: number;
        targetRuns: number | null;
        requiredRuns: number | null;
        remainingBalls: number | null;
        requiredRunRate: number | null;
        resultText: string | null;
        totalBallsBowledInCycle: number;
    };
    overallLeaders: {
        topScorers: RankedBatter[];
        topWicketTakers: RankedBowler[];
        bestEconomyBowlers: RankedBowler[];
        economyQualification: string;
        mostSixes: RankedBatter[];
        mostFours: RankedBatter[];
        highestScoringOver: OverAnalytics | null;
        highestScoringOvers: OverAnalytics[];
        mostEconomicalOvers: OverAnalytics[];
        highestPartnership: PartnershipStats | null;
        totalMatchFours: number;
        totalMatchSixes: number;
        totalMatchDotBalls: number;
        totalMatchWickets: number;
        totalMatchExtras: number;
        totalMaidens: number;
    };
    innings1: InningsAnalytics;
    innings2: InningsAnalytics | null;
    recentDeliveries: CompactDelivery[];
    inningsSummaries: Array<{
        innings: 1 | 2;
        summary: string;
        highlights: string[];
    }>;
    allPlayerNames: string[];
    matchups: HeadToHeadMatchup[];
    ballsByInnings: Record<1 | 2, BallRecord[]>;
}

export interface RetrievedPlayerDetail {
    name: string;
    innings: Array<{
        innings: 1 | 2;
        team: string;
        batting: BatterAnalytics | null;
        bowling: BowlerAnalytics | null;
        dismissalBall: CompactDelivery | null;
        vsBowlers: HeadToHeadMatchup[];
        vsBatters: HeadToHeadMatchup[];
    }>;
}

export interface RetrievedOverDetail {
    summary: OverAnalytics;
    deliveries: CompactDelivery[];
}

export interface RollingWindowSummary {
    label: string;
    innings: 1 | 2;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    fours: number;
    sixes: number;
    dotBalls: number;
}

export interface QueryScopedContext {
    scopedInnings: 1 | 2 | null;
    matchedPlayers: string[];
    matchedOvers: RetrievedOverDetail[];
    matchedMatchups: HeadToHeadMatchup[];
    playerDetails: RetrievedPlayerDetail[];
    rollingWindow: RollingWindowSummary | null;
    resolvedFromHistory: boolean;
}

export function formatBallLabel(ball: BallRecord): string {
    const base = `${ball.overNumber - 1}.${ball.ballInOver}`;
    if (!ball.isLegal && ball.extraType) {
        return `${base} (${ball.extraType})`;
    }
    return base;
}

function toCompactDelivery(ball: BallRecord): CompactDelivery {
    return {
        seq: ball.seq,
        innings: ball.innings,
        overNumber: ball.overNumber,
        ballLabel: formatBallLabel(ball),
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
        commentary: ball.commentary,
    };
}

function topWithTies<T>(
    sorted: T[],
    getKeyValue: (item: T) => number,
    minTopCount: number,
    filter?: (item: T) => boolean
): T[] {
    const pool = filter ? sorted.filter(filter) : sorted;
    if (pool.length === 0) return [];
    const bestValue = getKeyValue(pool[0]);
    const cutoff = Math.min(pool.length, minTopCount);
    const result = pool.slice(0, cutoff);
    for (let i = cutoff; i < pool.length; i++) {
        if (getKeyValue(pool[i]) === bestValue) {
            result.push(pool[i]);
        } else {
            break;
        }
    }
    return result;
}

function getPhaseRanges(oversLimit: number): Array<{
    phase: PhaseStats['phase'];
    startOver: number;
    endOver: number;
}> {
    if (oversLimit >= 20) {
        return [
            { phase: 'powerplay', startOver: 1, endOver: 6 },
            { phase: 'middle', startOver: 7, endOver: 15 },
            { phase: 'death', startOver: 16, endOver: oversLimit },
        ];
    }
    if (oversLimit >= 10) {
        const ppEnd = Math.max(2, Math.floor(oversLimit * 0.3));
        const deathStart = Math.max(ppEnd + 2, oversLimit - 2);
        return [
            { phase: 'powerplay', startOver: 1, endOver: ppEnd },
            { phase: 'middle', startOver: ppEnd + 1, endOver: deathStart - 1 },
            { phase: 'death', startOver: deathStart, endOver: oversLimit },
        ];
    }
    if (oversLimit >= 3) {
        const ppEnd = Math.max(1, Math.floor(oversLimit / 3));
        const deathStart = Math.max(ppEnd + 2, oversLimit);
        return [
            { phase: 'powerplay', startOver: 1, endOver: ppEnd },
            { phase: 'middle', startOver: ppEnd + 1, endOver: deathStart - 1 },
            { phase: 'death', startOver: deathStart, endOver: oversLimit },
        ];
    }
    return [{ phase: 'powerplay', startOver: 1, endOver: oversLimit }];
}

function computeBestEconomy(bowlers: RankedBowler[]): {
    list: RankedBowler[];
    qualification: string;
} {
    const withBalls = bowlers.filter((bw) => bw.legalBalls > 0);
    if (withBalls.length === 0) {
        return { list: [], qualification: 'no legal balls bowled yet' };
    }
    const qualified = withBalls.filter((bw) => bw.legalBalls >= 6);
    const pool = qualified.length > 0 ? qualified : withBalls;
    const qualification =
        qualified.length > 0
            ? 'min 6 legal balls (1.0 over)'
            : 'all bowlers with at least 1 legal ball (no bowler has 6+ legal balls yet)';

    const sorted = [...pool].sort(
        (a, b) => a.economy - b.economy || b.legalBalls - a.legalBalls
    );
    return {
        list: topWithTies(sorted, (bw) => bw.economy, 5),
        qualification,
    };
}

function computeInningsAnalytics(
    inn: InningsScoreboard,
    balls: BallRecord[],
    oversLimit: number
): InningsAnalytics {
    const batterExtrasMap = new Map<
        string,
        { dotBalls: number; ones: number; twos: number; threes: number }
    >();
    const bowlerExtrasMap = new Map<
        string,
        {
            dotBalls: number;
            foursConceded: number;
            sixesConceded: number;
            wides: number;
            noballs: number;
            maidens: number;
        }
    >();
    const overMap = new Map<
        number,
        {
            bowlers: Set<string>;
            runs: number;
            bowlerRuns: number;
            wickets: number;
            extras: number;
            fours: number;
            sixes: number;
            dotBalls: number;
            legalBalls: number;
        }
    >();

    const getBatterExtra = (name: string) => {
        let entry = batterExtrasMap.get(name);
        if (!entry) {
            entry = { dotBalls: 0, ones: 0, twos: 0, threes: 0 };
            batterExtrasMap.set(name, entry);
        }
        return entry;
    };

    const getBowlerExtra = (name: string) => {
        let entry = bowlerExtrasMap.get(name);
        if (!entry) {
            entry = {
                dotBalls: 0,
                foursConceded: 0,
                sixesConceded: 0,
                wides: 0,
                noballs: 0,
                maidens: 0,
            };
            bowlerExtrasMap.set(name, entry);
        }
        return entry;
    };

    const fallOfWickets: EnrichedFallOfWicket[] = [];
    const partnerships: PartnershipStats[] = [];

    let runningScore = 0;
    let runningLegalBalls = 0;
    let runningWickets = 0;
    let totalDotBalls = 0;

    let currentStand: {
        batter1: string;
        batter2: string;
        runs: number;
        balls: number;
        extras: number;
        fours: number;
        sixes: number;
    } | null = null;

    for (const ball of balls) {
        runningScore += ball.runsTotal;
        if (ball.isLegal) runningLegalBalls += 1;

        const isBatterBall = ball.extraType !== 'wide';
        const be = getBatterExtra(ball.striker);
        if (isBatterBall) {
            if (ball.runsBatter === 0) be.dotBalls += 1;
            else if (ball.runsBatter === 1) be.ones += 1;
            else if (ball.runsBatter === 2) be.twos += 1;
            else if (ball.runsBatter === 3) be.threes += 1;
        }

        const bw = getBowlerExtra(ball.bowler);
        const isDot = ball.isLegal && ball.runsTotal === 0;
        if (isDot) {
            bw.dotBalls += 1;
            totalDotBalls += 1;
        }
        if (ball.runsBatter === 4) bw.foursConceded += 1;
        if (ball.runsBatter === 6) bw.sixesConceded += 1;
        if (ball.extraType === 'wide') bw.wides += ball.runsExtras;
        if (ball.extraType === 'noball') bw.noballs += ball.runsExtras;

        let ov = overMap.get(ball.overNumber);
        if (!ov) {
            ov = {
                bowlers: new Set(),
                runs: 0,
                bowlerRuns: 0,
                wickets: 0,
                extras: 0,
                fours: 0,
                sixes: 0,
                dotBalls: 0,
                legalBalls: 0,
            };
            overMap.set(ball.overNumber, ov);
        }
        ov.bowlers.add(ball.bowler);
        ov.runs += ball.runsTotal;
        const bowlerExtraCharge =
            ball.extraType === 'wide' || ball.extraType === 'noball' ? ball.runsExtras : 0;
        ov.bowlerRuns += ball.runsBatter + bowlerExtraCharge;
        if (ball.isWicket) ov.wickets += 1;
        ov.extras += ball.runsExtras;
        if (ball.runsBatter === 4) ov.fours += 1;
        if (ball.runsBatter === 6) ov.sixes += 1;
        if (isDot) ov.dotBalls += 1;
        if (ball.isLegal) ov.legalBalls += 1;

        if (!currentStand) {
            currentStand = {
                batter1: ball.striker,
                batter2: ball.nonStriker,
                runs: 0,
                balls: 0,
                extras: 0,
                fours: 0,
                sixes: 0,
            };
        }
        currentStand.runs += ball.runsTotal;
        if (isBatterBall) currentStand.balls += 1;
        currentStand.extras += ball.runsExtras;
        if (ball.runsBatter === 4) currentStand.fours += 1;
        if (ball.runsBatter === 6) currentStand.sixes += 1;

        if (ball.isWicket) {
            runningWickets += 1;
            const outName = ball.dismissedBatter ?? ball.striker;
            const oversLabel = formatOvers(runningLegalBalls);

            fallOfWickets.push({
                wicketNumber: runningWickets,
                score: runningScore,
                overs: oversLabel,
                overNumber: ball.overNumber,
                ballLabel: formatBallLabel(ball),
                batter: outName,
                bowler: ball.bowler,
                wicketType: ball.wicketType,
                commentary: ball.commentary,
            });

            partnerships.push({
                innings: inn.innings,
                battingTeam: inn.battingTeam,
                wicketNumber: runningWickets,
                batter1: currentStand.batter1,
                batter2: currentStand.batter2,
                runs: currentStand.runs,
                balls: currentStand.balls,
                extras: currentStand.extras,
                fours: currentStand.fours,
                sixes: currentStand.sixes,
                endScore: runningScore,
                endOvers: oversLabel,
                dismissedBatter: outName,
                isUnbroken: false,
            });
            currentStand = null;
        }
    }

    let currentPartnership: PartnershipStats | null = null;
    if (currentStand) {
        currentPartnership = {
            innings: inn.innings,
            battingTeam: inn.battingTeam,
            wicketNumber: null,
            batter1: currentStand.batter1,
            batter2: currentStand.batter2,
            runs: currentStand.runs,
            balls: currentStand.balls,
            extras: currentStand.extras,
            fours: currentStand.fours,
            sixes: currentStand.sixes,
            endScore: runningScore,
            endOvers: formatOvers(runningLegalBalls),
            dismissedBatter: null,
            isUnbroken: true,
        };
        partnerships.push(currentPartnership);
    }

    const overSummaries: OverAnalytics[] = Array.from(overMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([over, data]) => {
            const bowlersList = Array.from(data.bowlers);
            const isComplete = data.legalBalls >= 6;
            const isMaiden = isComplete && data.bowlerRuns === 0;
            if (isMaiden && bowlersList.length === 1) {
                getBowlerExtra(bowlersList[0]).maidens += 1;
            }
            return {
                innings: inn.innings,
                battingTeam: inn.battingTeam,
                bowlingTeam: inn.bowlingTeam,
                over,
                bowlers: bowlersList,
                runs: data.runs,
                wickets: data.wickets,
                extras: data.extras,
                fours: data.fours,
                sixes: data.sixes,
                dotBalls: data.dotBalls,
                legalBalls: data.legalBalls,
                isComplete,
                isMaiden,
            };
        });

    const batters: BatterAnalytics[] = inn.batters.map((b) => {
        const extra = getBatterExtra(b.name);
        const boundaryRuns = b.fours * 4 + b.sixes * 6;
        return {
            ...b,
            ...extra,
            boundaryRuns,
            boundaryPct: b.runs > 0 ? Number(((boundaryRuns * 100) / b.runs).toFixed(1)) : 0,
        };
    });

    const bowlers: BowlerAnalytics[] = inn.bowlers.map((bw) => ({
        ...bw,
        ...getBowlerExtra(bw.name),
    }));

    const phases: PhaseStats[] = getPhaseRanges(oversLimit)
        .map((range) => {
            const phaseOvers = overSummaries.filter(
                (o) => o.over >= range.startOver && o.over <= range.endOver
            );
            if (phaseOvers.length === 0) return null;
            const runs = phaseOvers.reduce((s, o) => s + o.runs, 0);
            const wickets = phaseOvers.reduce((s, o) => s + o.wickets, 0);
            const legalBalls = phaseOvers.reduce((s, o) => s + o.legalBalls, 0);
            return {
                phase: range.phase,
                startOver: range.startOver,
                endOver: range.endOver,
                runs,
                wickets,
                legalBalls,
                overs: formatOvers(legalBalls),
                runRate: calcRunRate(runs, legalBalls),
                fours: phaseOvers.reduce((s, o) => s + o.fours, 0),
                sixes: phaseOvers.reduce((s, o) => s + o.sixes, 0),
                dotBalls: phaseOvers.reduce((s, o) => s + o.dotBalls, 0),
            };
        })
        .filter((p): p is PhaseStats => p !== null);

    const rankedBatters: RankedBatter[] = batters.map((b) => ({
        ...b,
        innings: inn.innings,
        team: inn.battingTeam,
    }));
    const rankedBowlers: RankedBowler[] = bowlers.map((bw) => ({
        ...bw,
        innings: inn.innings,
        team: inn.bowlingTeam,
    }));

    const sortedScorers = [...rankedBatters].sort(
        (a, b) => b.runs - a.runs || a.balls - b.balls
    );
    const sortedWickets = [...rankedBowlers].sort(
        (a, b) =>
            b.wickets - a.wickets ||
            a.runsConceded - b.runsConceded ||
            b.legalBalls - a.legalBalls
    );
    const sortedSixes = [...rankedBatters]
        .filter((b) => b.sixes > 0)
        .sort((a, b) => b.sixes - a.sixes || b.runs - a.runs);
    const sortedFours = [...rankedBatters]
        .filter((b) => b.fours > 0)
        .sort((a, b) => b.fours - a.fours || b.runs - a.runs);
    const eco = computeBestEconomy(rankedBowlers);

    const sortedOversHigh = [...overSummaries].sort(
        (a, b) => b.runs - a.runs || a.over - b.over
    );
    const completedOvers = overSummaries.filter((o) => o.isComplete);
    const sortedOversLow = [...completedOvers].sort(
        (a, b) => a.runs - b.runs || b.wickets - a.wickets || a.over - b.over
    );

    const sortedPartnerships = [...partnerships].sort(
        (a, b) => b.runs - a.runs || a.balls - b.balls
    );

    return {
        innings: inn.innings,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        score: `${inn.runs}/${inn.wickets}`,
        runs: inn.runs,
        wickets: inn.wickets,
        overs: inn.overs,
        legalBalls: inn.legalBalls,
        runRate: inn.runRate,
        extras: inn.extras,
        currentStriker: inn.striker,
        currentNonStriker: inn.nonStriker,
        currentBowler: inn.bowler,
        totalFours: batters.reduce((s, b) => s + b.fours, 0),
        totalSixes: batters.reduce((s, b) => s + b.sixes, 0),
        totalDotBalls,
        batters,
        bowlers,
        fallOfWickets,
        overRuns: inn.overRuns,
        overSummaries,
        partnerships,
        currentPartnership,
        phases,
        leaders: {
            topScorers: topWithTies(sortedScorers, (b) => b.runs, 5),
            topWicketTakers: topWithTies(
                sortedWickets,
                (bw) => bw.wickets,
                5,
                (bw) => bw.wickets > 0
            ),
            bestEconomyBowlers: eco.list,
            economyQualification: eco.qualification,
            mostSixes: topWithTies(sortedSixes, (b) => b.sixes, 3),
            mostFours: topWithTies(sortedFours, (b) => b.fours, 3),
            highestScoringOvers: topWithTies(sortedOversHigh, (o) => o.runs, 1),
            mostEconomicalOvers: topWithTies(sortedOversLow, (o) => o.runs, 1),
            highestPartnership: sortedPartnerships[0] ?? null,
        },
    };
}

function computeMatchups(balls: BallRecord[]): HeadToHeadMatchup[] {
    const map = new Map<
        string,
        {
            innings: 1 | 2;
            batter: string;
            bowler: string;
            runs: number;
            balls: number;
            dotBalls: number;
            fours: number;
            sixes: number;
            dismissals: number;
        }
    >();

    for (const ball of balls) {
        const key = `${ball.innings}|${ball.striker}|${ball.bowler}`;
        let entry = map.get(key);
        if (!entry) {
            entry = {
                innings: ball.innings,
                batter: ball.striker,
                bowler: ball.bowler,
                runs: 0,
                balls: 0,
                dotBalls: 0,
                fours: 0,
                sixes: 0,
                dismissals: 0,
            };
            map.set(key, entry);
        }

        if (ball.extraType !== 'wide') {
            entry.balls += 1;
            if (ball.runsBatter === 0 && ball.isLegal && ball.runsTotal === 0) {
                entry.dotBalls += 1;
            }
        }
        entry.runs += ball.runsBatter;
        if (ball.runsBatter === 4) entry.fours += 1;
        if (ball.runsBatter === 6) entry.sixes += 1;
        if (
            ball.isWicket &&
            ball.wicketType !== 'runout' &&
            (ball.dismissedBatter ?? ball.striker) === ball.striker
        ) {
            entry.dismissals += 1;
        }
    }

    return Array.from(map.values()).map((m) => ({
        ...m,
        strikeRate: m.balls > 0 ? Number(((m.runs * 100) / m.balls).toFixed(2)) : 0,
    }));
}

export function buildMatchAnalytics(
    board: MatchScoreboard,
    cycleBalls: BallRecord[],
    summaries: InningsSummaryRecord[]
): MatchAnalytics {
    const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
    const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

    const innings1 = computeInningsAnalytics(
        board.innings1,
        inn1Balls,
        board.match.oversLimit
    );
    const innings2 = board.innings2
        ? computeInningsAnalytics(board.innings2, inn2Balls, board.match.oversLimit)
        : null;

    const inningsList = innings2 ? [innings1, innings2] : [innings1];

    const allBatters: RankedBatter[] = inningsList.flatMap((inn) =>
        inn.batters.map((b) => ({ ...b, innings: inn.innings, team: inn.battingTeam }))
    );
    const allBowlers: RankedBowler[] = inningsList.flatMap((inn) =>
        inn.bowlers.map((bw) => ({ ...bw, innings: inn.innings, team: inn.bowlingTeam }))
    );
    const allOvers: OverAnalytics[] = inningsList.flatMap((inn) => inn.overSummaries);
    const allPartnerships: PartnershipStats[] = inningsList.flatMap(
        (inn) => inn.partnerships
    );

    const sortedScorers = [...allBatters].sort(
        (a, b) => b.runs - a.runs || a.balls - b.balls
    );
    const sortedWickets = [...allBowlers].sort(
        (a, b) =>
            b.wickets - a.wickets ||
            a.runsConceded - b.runsConceded ||
            b.legalBalls - a.legalBalls
    );
    const eco = computeBestEconomy(allBowlers);
    const sortedSixes = [...allBatters]
        .filter((b) => b.sixes > 0)
        .sort((a, b) => b.sixes - a.sixes || b.runs - a.runs);
    const sortedFours = [...allBatters]
        .filter((b) => b.fours > 0)
        .sort((a, b) => b.fours - a.fours || b.runs - a.runs);

    const sortedOversHigh = [...allOvers].sort(
        (a, b) => b.runs - a.runs || a.innings - b.innings || a.over - b.over
    );
    const completedOvers = allOvers.filter((o) => o.isComplete);
    const sortedOversLow = [...completedOvers].sort(
        (a, b) => a.runs - b.runs || b.wickets - a.wickets || a.innings - b.innings
    );
    const highestOvers = topWithTies(sortedOversHigh, (o) => o.runs, 1);

    const sortedPartnerships = [...allPartnerships].sort(
        (a, b) => b.runs - a.runs || a.balls - b.balls
    );

    const nameSet = new Set<string>();
    for (const b of allBatters) nameSet.add(b.name);
    for (const bw of allBowlers) nameSet.add(bw.name);

    return {
        match: {
            id: board.match.id,
            title: board.match.title,
            teamA: board.match.teamA,
            teamB: board.match.teamB,
            status: board.match.status,
            cycleNumber: board.match.cycleNumber,
            lastSeq: board.match.lastSeq,
            oversLimit: board.match.oversLimit,
            currentInnings: board.match.currentInnings,
            battingTeam: board.activeInnings.battingTeam,
            bowlingTeam: board.activeInnings.bowlingTeam,
            currentScore: `${board.activeInnings.runs}/${board.activeInnings.wickets}`,
            currentOvers: board.activeInnings.overs,
            currentRunRate: board.activeInnings.runRate,
            targetRuns: board.targetRuns,
            requiredRuns: board.requiredRuns,
            remainingBalls: board.remainingBalls,
            requiredRunRate: board.requiredRunRate,
            resultText: board.match.resultText,
            totalBallsBowledInCycle: cycleBalls.length,
        },
        overallLeaders: {
            topScorers: topWithTies(sortedScorers, (b) => b.runs, 5),
            topWicketTakers: topWithTies(
                sortedWickets,
                (bw) => bw.wickets,
                5,
                (bw) => bw.wickets > 0
            ),
            bestEconomyBowlers: eco.list,
            economyQualification: eco.qualification,
            mostSixes: topWithTies(sortedSixes, (b) => b.sixes, 3),
            mostFours: topWithTies(sortedFours, (b) => b.fours, 3),
            highestScoringOver: highestOvers[0] ?? null,
            highestScoringOvers: highestOvers,
            mostEconomicalOvers: topWithTies(sortedOversLow, (o) => o.runs, 1),
            highestPartnership: sortedPartnerships[0] ?? null,
            totalMatchFours: inningsList.reduce((s, i) => s + i.totalFours, 0),
            totalMatchSixes: inningsList.reduce((s, i) => s + i.totalSixes, 0),
            totalMatchDotBalls: inningsList.reduce((s, i) => s + i.totalDotBalls, 0),
            totalMatchWickets: inningsList.reduce((s, i) => s + i.wickets, 0),
            totalMatchExtras: inningsList.reduce((s, i) => s + i.extras.total, 0),
            totalMaidens: allBowlers.reduce((s, bw) => s + bw.maidens, 0),
        },
        innings1,
        innings2,
        recentDeliveries: cycleBalls.slice(-12).map(toCompactDelivery),
        inningsSummaries: summaries.map((s) => ({
            innings: s.innings,
            summary: s.summary,
            highlights: s.highlights,
        })),
        allPlayerNames: Array.from(nameSet),
        matchups: computeMatchups(cycleBalls),
        ballsByInnings: {
            1: inn1Balls,
            2: inn2Balls,
        },
    };
}

function escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function teamInitials(team: string): string {
    return team
        .split(/\s+/)
        .filter((w) => w.length > 0)
        .map((w) => w[0])
        .join('')
        .toLowerCase();
}

function detectScopedInnings(text: string, analytics: MatchAnalytics): 1 | 2 | null {
    const q = text.toLowerCase();
    if (/\b(1st|first)\s+inn(?:ings)?\b|\binn(?:ings)?\s*1\b/.test(q)) {
        return 1;
    }
    if (/\b(2nd|second)\s+inn(?:ings)?\b|\binn(?:ings)?\s*2\b/.test(q)) {
        return 2;
    }

    const inn1Team = analytics.innings1.battingTeam.toLowerCase();
    const inn2Team = analytics.innings2?.battingTeam.toLowerCase() ?? null;
    const matchTeam = (teamName: string): boolean => {
        if (q.includes(teamName)) return true;
        const abbr = teamInitials(teamName);
        if (abbr.length >= 2 && new RegExp(`\\b${escapeRegExp(abbr)}\\b`, 'i').test(q)) {
            return true;
        }
        const distinctive = teamName
            .split(/\s+/)
            .filter((t) => t.length >= 5 && !['kings', 'super', 'royal', 'india', 'united'].includes(t));
        return distinctive.some((tok) => new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i').test(q));
    };

    const hit1 = matchTeam(inn1Team);
    const hit2 = inn2Team ? matchTeam(inn2Team) : false;
    if (hit1 && !hit2) return 1;
    if (hit2 && !hit1) return 2;
    return null;
}

const STOP_NAME_TOKENS = new Set([
    'king',
    'sing',
    'khan',
    'ali',
    'dev',
    'roy',
    'das',
    'red',
    'lee',
    'ray',
    'run',
    'out',
    'over',
    'ball',
    'team',
    'best',
    'most',
    'last',
    'high',
    'hits',
    'four',
    'six',
]);

export function findPlayersInText(text: string, allPlayerNames: string[]): string[] {
    const q = text.toLowerCase();
    const matched = new Map<string, number>();

    // First pass: exact full-name matches (highest confidence)
    for (const fullName of allPlayerNames) {
        const lower = fullName.toLowerCase();
        if (new RegExp(`\\b${escapeRegExp(lower)}\\b`, 'i').test(q)) {
            matched.set(fullName, 100);
        }
    }

    // Build surname frequency map so ambiguous surnames require an initial/first token
    const surnameCounts = new Map<string, number>();
    for (const fullName of allPlayerNames) {
        const parts = fullName.toLowerCase().split(/\s+/).filter(Boolean);
        const surname = parts[parts.length - 1];
        if (surname) {
            surnameCounts.set(surname, (surnameCounts.get(surname) ?? 0) + 1);
        }
    }

    for (const fullName of allPlayerNames) {
        if (matched.has(fullName)) continue;
        const parts = fullName.toLowerCase().split(/\s+/).filter(Boolean);
        if (parts.length === 0) continue;

        const surname = parts[parts.length - 1];
        const firstPart = parts[0];

        // Check "first initial + surname" or "first name + surname"
        if (parts.length >= 2 && surname.length >= 3) {
            const firstHit =
                firstPart.length >= 3 &&
                new RegExp(`\\b${escapeRegExp(firstPart)}\\b`, 'i').test(q);
            const surnameHit = new RegExp(`\\b${escapeRegExp(surname)}\\b`, 'i').test(q);
            const initialHit =
                firstPart.length > 0 &&
                new RegExp(`\\b${escapeRegExp(firstPart[0])}\\.?\\s+${escapeRegExp(surname)}\\b`, 'i').test(q);

            if (initialHit) {
                matched.set(fullName, 90);
                continue;
            }
            if (firstHit && surnameHit) {
                matched.set(fullName, 95);
                continue;
            }
            if (surnameHit && (surnameCounts.get(surname) ?? 0) === 1 && !STOP_NAME_TOKENS.has(surname)) {
                matched.set(fullName, 70);
                continue;
            }
            if (firstHit && !STOP_NAME_TOKENS.has(firstPart)) {
                matched.set(fullName, 50);
            }
        } else if (
            surname.length >= 3 &&
            !STOP_NAME_TOKENS.has(surname) &&
            new RegExp(`\\b${escapeRegExp(surname)}\\b`, 'i').test(q)
        ) {
            matched.set(fullName, 70);
        }
    }

    return Array.from(matched.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name]) => name)
        .slice(0, 4);
}

function findOverTargetsInText(
    text: string,
    analytics: MatchAnalytics,
    scopedInnings: 1 | 2 | null
): Array<{ innings: 1 | 2; over: number }> {
    const q = text.toLowerCase();
    const targets: Array<{ innings: 1 | 2; over: number }> = [];
    const seen = new Set<string>();

    const activeInningsNum = analytics.match.currentInnings;
    const defaultInnings = scopedInnings ?? activeInningsNum;

    const addTarget = (inn: 1 | 2, over: number) => {
        if (over < 1 || over > analytics.match.oversLimit) return;
        const innData = inn === 2 ? analytics.innings2 : analytics.innings1;
        if (!innData || !innData.overSummaries.some((o) => o.over === over)) return;
        const key = `${inn}:${over}`;
        if (seen.has(key)) return;
        seen.add(key);
        targets.push({ innings: inn, over });
    };

    for (const m of q.matchAll(/\bovers?\s*(?:number\s*|no\.?\s*)?(\d{1,2})\b/gi)) {
        const overNum = Number(m[1]);
        if (scopedInnings) {
            addTarget(scopedInnings, overNum);
        } else {
            addTarget(1, overNum);
            if (analytics.innings2) addTarget(2, overNum);
        }
    }

    for (const m of q.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)\s+over\b/gi)) {
        const overNum = Number(m[1]);
        if (scopedInnings) {
            addTarget(scopedInnings, overNum);
        } else {
            addTarget(1, overNum);
            if (analytics.innings2) addTarget(2, overNum);
        }
    }

    const activeData =
        defaultInnings === 2 && analytics.innings2
            ? analytics.innings2
            : analytics.innings1;
    const lastOver = activeData.overSummaries[activeData.overSummaries.length - 1];
    const prevComplete = [...activeData.overSummaries]
        .reverse()
        .find((o) => o.isComplete);

    if (/\b(this|current)\s+over\b/.test(q) && lastOver) {
        addTarget(defaultInnings, lastOver.over);
    }
    if (/\b(last|previous)\s+over\b/.test(q)) {
        const target =
            lastOver && !lastOver.isComplete && prevComplete ? prevComplete : lastOver;
        if (target) addTarget(defaultInnings, target.over);
    }
    if (/\b(first|opening)\s+over\b/.test(q)) {
        addTarget(defaultInnings, 1);
    }
    if (/\b(final)\s+over\b/.test(q) && lastOver) {
        addTarget(defaultInnings, lastOver.over);
    }

    return targets.slice(0, 4);
}

function buildRollingWindow(
    text: string,
    analytics: MatchAnalytics,
    scopedInnings: 1 | 2 | null
): RollingWindowSummary | null {
    const q = text.toLowerCase();
    const targetInn = scopedInnings ?? analytics.match.currentInnings;
    const balls = analytics.ballsByInnings[targetInn];
    if (balls.length === 0) return null;

    const oversMatch = q.match(/\blast\s+(\d{1,2})\s+overs?\b/i);
    const ballsMatch = q.match(/\blast\s+(\d{1,2})\s+balls?\b/i);

    let slice: BallRecord[] = [];
    let label = '';

    if (oversMatch) {
        const n = Math.min(20, Math.max(1, Number(oversMatch[1])));
        const maxOver = balls[balls.length - 1].overNumber;
        const startOver = Math.max(1, maxOver - n + 1);
        slice = balls.filter((b) => b.overNumber >= startOver);
        label = `last ${n} over${n === 1 ? '' : 's'} (Ov ${startOver}-${maxOver})`;
    } else if (ballsMatch) {
        const n = Math.min(60, Math.max(1, Number(ballsMatch[1])));
        slice = balls.slice(-n);
        label = `last ${slice.length} ball${slice.length === 1 ? '' : 's'}`;
    } else if (/\bmomentum\b|\brecently\b|\brecent\s+run\s+rate\b/.test(q)) {
        const maxOver = balls[balls.length - 1].overNumber;
        const startOver = Math.max(1, maxOver - 2);
        slice = balls.filter((b) => b.overNumber >= startOver);
        label = `recent overs (Ov ${startOver}-${maxOver})`;
    } else {
        return null;
    }

    if (slice.length === 0) return null;

    const runs = slice.reduce((s, b) => s + b.runsTotal, 0);
    const wickets = slice.reduce((s, b) => s + (b.isWicket ? 1 : 0), 0);
    const legalBalls = slice.reduce((s, b) => s + (b.isLegal ? 1 : 0), 0);
    return {
        label,
        innings: targetInn,
        runs,
        wickets,
        legalBalls,
        overs: formatOvers(legalBalls),
        runRate: calcRunRate(runs, legalBalls),
        fours: slice.reduce((s, b) => s + (b.runsBatter === 4 ? 1 : 0), 0),
        sixes: slice.reduce((s, b) => s + (b.runsBatter === 6 ? 1 : 0), 0),
        dotBalls: slice.reduce(
            (s, b) => s + (b.isLegal && b.runsTotal === 0 ? 1 : 0),
            0
        ),
    };
}

function hasReferencePronoun(text: string): boolean {
    return /\b(he|him|his|they|them|their|that player|this player|that batter|this batter|that bowler|this bowler|that over|this same over|same over)\b/i.test(
        text
    );
}

export function retrieveQueryContext(
    question: string,
    history: AskHistoryTurn[] | undefined,
    analytics: MatchAnalytics
): QueryScopedContext {
    let scopedInnings = detectScopedInnings(question, analytics);
    let matchedPlayers = findPlayersInText(question, analytics.allPlayerNames);
    let overTargets = findOverTargetsInText(question, analytics, scopedInnings);
    let resolvedFromHistory = false;

    if (
        history &&
        history.length > 0 &&
        hasReferencePronoun(question) &&
        (matchedPlayers.length === 0 || overTargets.length === 0)
    ) {
        const recent = [...history].reverse().slice(0, 2);
        for (const turn of recent) {
            const combined = `${turn.question} ${turn.answer}`;
            if (scopedInnings === null) {
                scopedInnings = detectScopedInnings(combined, analytics);
            }
            if (matchedPlayers.length === 0) {
                const hp = findPlayersInText(combined, analytics.allPlayerNames);
                if (hp.length > 0) {
                    matchedPlayers = hp.slice(0, 2);
                    resolvedFromHistory = true;
                }
            }
            if (overTargets.length === 0 && /\b(that|same)\s+over\b/i.test(question)) {
                const ho = findOverTargetsInText(combined, analytics, scopedInnings);
                if (ho.length > 0) {
                    overTargets = ho.slice(0, 2);
                    resolvedFromHistory = true;
                }
            }
            if (resolvedFromHistory) break;
        }
    }

    const inningsList = analytics.innings2
        ? [analytics.innings1, analytics.innings2]
        : [analytics.innings1];

    const playerDetails: RetrievedPlayerDetail[] = matchedPlayers.map((name) => ({
        name,
        innings: inningsList
            .map((inn) => {
                const batting = inn.batters.find((b) => b.name === name) ?? null;
                const bowling = inn.bowlers.find((bw) => bw.name === name) ?? null;
                if (!batting && !bowling) return null;

                const dismissBall =
                    batting && batting.isOut
                        ? analytics.ballsByInnings[inn.innings].find(
                            (b) => b.isWicket && (b.dismissedBatter ?? b.striker) === name
                        ) ?? null
                        : null;

                const vsBowlers = analytics.matchups
                    .filter((m) => m.innings === inn.innings && m.batter === name)
                    .sort((a, b) => b.runs - a.runs || b.balls - a.balls)
                    .slice(0, 6);

                const vsBatters = analytics.matchups
                    .filter((m) => m.innings === inn.innings && m.bowler === name)
                    .sort((a, b) => b.balls - a.balls || b.runs - a.runs)
                    .slice(0, 6);

                return {
                    innings: inn.innings,
                    team: batting ? inn.battingTeam : inn.bowlingTeam,
                    batting,
                    bowling,
                    dismissalBall: dismissBall ? toCompactDelivery(dismissBall) : null,
                    vsBowlers,
                    vsBatters,
                };
            })
            .filter((entry): entry is NonNullable<typeof entry> => entry !== null),
    }));

    const matchedOvers: RetrievedOverDetail[] = overTargets
        .map(({ innings, over }) => {
            const inn = innings === 2 ? analytics.innings2 : analytics.innings1;
            const summary = inn?.overSummaries.find((o) => o.over === over);
            if (!summary) return null;
            const deliveries = analytics.ballsByInnings[innings]
                .filter((b) => b.overNumber === over)
                .map(toCompactDelivery);
            return { summary, deliveries };
        })
        .filter((item): item is RetrievedOverDetail => item !== null);

    const matchedMatchups =
        matchedPlayers.length >= 2
            ? analytics.matchups.filter(
                (m) =>
                    matchedPlayers.includes(m.batter) &&
                    matchedPlayers.includes(m.bowler)
            )
            : [];

    return {
        scopedInnings,
        matchedPlayers,
        matchedOvers,
        matchedMatchups,
        playerDetails,
        rollingWindow: buildRollingWindow(question, analytics, scopedInnings),
        resolvedFromHistory,
    };
}

/**
 * Compact JSON sent to the LLM: excludes raw ballsByInnings and full matchups list
 * so prompts stay small while preserving 100% accuracy and targeted retrieval slices.
 */
export function buildLlmContextPayload(
    analytics: MatchAnalytics,
    retrieved: QueryScopedContext
) {
    const formatInnings = (inn: InningsAnalytics) => ({
        innings: inn.innings,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        score: inn.score,
        runs: inn.runs,
        wickets: inn.wickets,
        overs: inn.overs,
        legalBalls: inn.legalBalls,
        runRate: inn.runRate,
        extras: inn.extras,
        currentStriker: inn.currentStriker,
        currentNonStriker: inn.currentNonStriker,
        currentBowler: inn.currentBowler,
        totalFours: inn.totalFours,
        totalSixes: inn.totalSixes,
        totalDotBalls: inn.totalDotBalls,
        leaders: inn.leaders,
        currentPartnership: inn.currentPartnership,
        partnerships: inn.partnerships,
        phases: inn.phases,
        batters: inn.batters,
        bowlers: inn.bowlers,
        fallOfWickets: inn.fallOfWickets,
        overSummaries: inn.overSummaries,
    });

    return {
        match: analytics.match,
        overallLeaders: analytics.overallLeaders,
        innings1: formatInnings(analytics.innings1),
        innings2: analytics.innings2 ? formatInnings(analytics.innings2) : null,
        recentDeliveries: analytics.recentDeliveries,
        inningsSummaries: analytics.inningsSummaries,
        retrievedDetails: {
            scopedInnings: retrieved.scopedInnings,
            matchedPlayers: retrieved.playerDetails,
            matchedMatchups: retrieved.matchedMatchups,
            matchedOvers: retrieved.matchedOvers,
            rollingWindow: retrieved.rollingWindow,
        },
    };
}

export function buildDynamicFollowUps(
    analytics: MatchAnalytics,
    retrieved: QueryScopedContext,
    currentQuestion: string
): string[] {
    const qLower = currentQuestion.toLowerCase();
    const candidates: string[] = [];

    const active =
        analytics.match.currentInnings === 2 && analytics.innings2
            ? analytics.innings2
            : analytics.innings1;

    if (retrieved.matchedPlayers.length === 1) {
        const p = retrieved.matchedPlayers[0];
        const isBatter = active.batters.some((b) => b.name === p) ||
            analytics.innings1.batters.some((b) => b.name === p);
        if (isBatter) {
            candidates.push(`How many boundaries has ${p} hit?`);
        }
        const isBowler = active.bowlers.some((bw) => bw.name === p) ||
            analytics.innings1.bowlers.some((bw) => bw.name === p);
        if (isBowler) {
            candidates.push(`What is ${p}'s economy rate?`);
        }
    }

    if (analytics.match.status === 'live' && analytics.match.currentInnings === 2 && analytics.match.requiredRuns !== null) {
        candidates.push('What is the chase equation right now?');
    }
    if (analytics.match.status === 'live' && active.currentStriker) {
        candidates.push(`How is ${active.currentStriker} batting so far?`);
    }
    if (analytics.match.status === 'live' && active.currentBowler) {
        candidates.push(`What are ${active.currentBowler}'s bowling figures?`);
    }
    if (analytics.overallLeaders.highestScoringOver) {
        candidates.push('What happened in the highest scoring over?');
    }
    if (analytics.overallLeaders.highestPartnership) {
        candidates.push('What is the highest partnership so far?');
    }
    if (analytics.overallLeaders.topWicketTakers.length > 0) {
        candidates.push('Who has taken the most wickets?');
    }
    if (analytics.overallLeaders.bestEconomyBowlers.length > 0) {
        candidates.push('Which bowler has the best economy?');
    }

    const seen = new Set<string>([qLower]);
    const unique: string[] = [];
    for (const item of candidates) {
        const norm = item.toLowerCase();
        if (seen.has(norm)) continue;
        seen.add(norm);
        unique.push(item);
        if (unique.length >= 3) break;
    }
    return unique;
}
