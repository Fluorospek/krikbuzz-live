export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped';
export type MatchStatus = 'upcoming' | 'live' | 'completed';

export interface NormalizedDelivery {
    replayIndex: number;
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
    runsTotal: number;
    extraType: ExtraType | null;
    isLegal: boolean;
    isWicket: boolean;
    wicketType: WicketType | null;
    dismissedBatter: string | null;
}

export interface ReplayMatchData {
    title: string;
    teamA: string;
    teamB: string;
    oversLimit: number;
    battingFirst: string;
    bowlingFirst: string;
    venue: string | null;
    matchDate: string | null;
    deliveries: NormalizedDelivery[];
    innings1DeliveryCount: number;
    innings2DeliveryCount: number;
}

export interface BallRecord {
    seq: number;
    cycleNumber: number;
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
    runsTotal: number;
    extraType: ExtraType | null;
    isLegal: boolean;
    isWicket: boolean;
    wicketType: WicketType | null;
    dismissedBatter: string | null;
    commentary: string | null;
    createdAt?: string;
}

export interface BatterStats {
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    isOut: boolean;
    dismissal: string | null;
}

export interface BowlerStats {
    name: string;
    legalBalls: number;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: number;
}

export interface FallOfWicket {
    wicketNumber: number;
    score: number;
    overs: string;
    batter: string;
    overNumber: number;
}

export interface ExtrasBreakdown {
    wides: number;
    noballs: number;
    byes: number;
    legbyes: number;
    total: number;
}

export interface RecentBallChip {
    seq: number;
    overNumber: number;
    ballInOver: number;
    label: string;
    runsTotal: number;
    isWicket: boolean;
    isBoundary: boolean;
    extraType: ExtraType | null;
}

export interface InningsScoreboard {
    innings: 1 | 2;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    extras: ExtrasBreakdown;
    striker: string | null;
    nonStriker: string | null;
    bowler: string | null;
    batters: BatterStats[];
    bowlers: BowlerStats[];
    fallOfWickets: FallOfWicket[];
    overRuns: Record<number, number>;
    recentBalls: RecentBallChip[];
}

export interface MatchMeta {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    oversLimit: number;
    status: MatchStatus;
    cycleNumber: number;
    currentInnings: 1 | 2;
    battingTeam: string;
    bowlingTeam: string;
    targetRuns: number | null;
    resultText: string | null;
    lastSeq: number;
    updatedAt?: string;
}

export interface MatchScoreboard {
    match: MatchMeta;
    innings1: InningsScoreboard;
    innings2: InningsScoreboard | null;
    activeInnings: InningsScoreboard;
    targetRuns: number | null;
    requiredRuns: number | null;
    remainingBalls: number | null;
    requiredRunRate: number | null;
    currentOver: number;
    nextPredictableOver: { innings: 1 | 2; over: number } | null;
}