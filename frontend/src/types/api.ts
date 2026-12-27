export type UserRole = 'fan' | 'admin';
export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped';
export type MatchStatus = 'upcoming' | 'live' | 'completed';
export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface AuthUser {
    id: string;
    email: string;
    name: string;
    role: UserRole;
}

export interface AuthResponse {
    token: string;
    user: AuthUser;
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

export interface InningsSummaryRecord {
    id: string;
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    summary: string;
    highlights: string[];
    createdAt: string;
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
    inningsSummaries?: InningsSummaryRecord[];
}

export interface LeaderboardEntry {
    rank: number;
    userId: string;
    name: string;
    points: number;
    exactCalls: number;
    adjacentCalls: number;
    scoredPredictions: number;
    totalPredictions: number;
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

export type ChatReactionEmoji = '🔥' | '👏' | '😱' | '😂' | '🏏' | '💔';

export interface ChatReactionSummary {
    emoji: ChatReactionEmoji;
    count: number;
    reactedByMe?: boolean;
}

export interface ChatReplyPreview {
    id: string;
    userName: string;
    textPreview: string;
    isDeleted: boolean;
}

export interface ChatMessageRecord {
    id: string;
    matchId?: string;
    userId: string;
    userName: string;
    userRole?: UserRole;
    text: string;
    createdAt: string;
    replyTo?: ChatReplyPreview | null;
    reactions?: ChatReactionSummary[];
}

export interface ChatListResponse {
    matchId: string;
    messages: ChatMessageRecord[];
    hasMore: boolean;
    oldestId: string | null;
    newestId: string | null;
}

export interface AskCitation {
    label: string;
    value: string;
}

export interface AskMatchAsOf {
    cycleNumber: number;
    seq: number;
    innings: 1 | 2;
    score: string;
    overs: string;
    status: MatchStatus;
}

export interface AskHistoryTurn {
    question: string;
    answer: string;
}

export interface AskMatchResponse {
    matchId: string;
    answer: string;
    status: 'answered' | 'refused';
    source: 'llm' | 'cache' | 'fallback';
    asOf: AskMatchAsOf;
    citations: AskCitation[];
    followUps: string[];
    verified: boolean;
}

export type WsServerEvent =
    | {
        type: 'ball';
        matchId: string;
        seq: number;
        cycleNumber: number;
        ball: BallRecord;
        scoreboard?: MatchScoreboard;
    }
    | {
        type: 'commentary';
        matchId: string;
        seq: number;
        commentary: string;
    }
    | {
        type: 'chat';
        matchId: string;
        message: ChatMessageRecord;
    }
    | {
        type: 'chat_deleted';
        matchId: string;
        messageId: string;
    }
    | {
        type: 'chat_reaction';
        matchId: string;
        messageId: string;
        reactions: Array<{ emoji: ChatReactionEmoji; count: number }>;
    }
    | {
        type: 'leaderboard';
        matchId: string;
        cycleNumber: number;
        innings: 1 | 2;
        overNumber: number;
        runsInOver?: number;
        actualBucket?: PredictionBucket;
        scoredCount?: number;
        leaderboard?: LeaderboardEntry[];
    }
    | {
        type: 'innings_summary';
        matchId: string;
        cycleNumber: number;
        innings: 1 | 2;
        summary: string;
        highlights: string[];
    }
    | {
        type: 'match_reset';
        matchId: string;
        previousCycle: number;
        newCycle: number;
        match: MatchMeta;
    };