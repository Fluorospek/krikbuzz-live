import { BallRecord, MatchMeta, MatchScoreboard } from '../cricket/cricket.types';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface WsBallEvent {
    type: 'ball';
    matchId: string;
    seq: number;
    cycleNumber: number;
    ball: BallRecord;
    scoreboard?: MatchScoreboard;
}

export interface WsCommentaryEvent {
    type: 'commentary';
    matchId: string;
    seq: number;
    commentary: string;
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

export interface WsChatEvent {
    type: 'chat';
    matchId: string;
    message: {
        id: string;
        userId: string;
        userName: string;
        userRole?: 'fan' | 'admin';
        text: string;
        createdAt: string;
        replyTo?: ChatReplyPreview | null;
        reactions?: ChatReactionSummary[];
    };
}

export interface WsChatDeletedEvent {
    type: 'chat_deleted';
    matchId: string;
    messageId: string;
}

export interface WsChatReactionEvent {
    type: 'chat_reaction';
    matchId: string;
    messageId: string;
    reactions: Array<{ emoji: ChatReactionEmoji; count: number }>;
}

export interface WsLeaderboardEvent {
    type: 'leaderboard';
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    overNumber: number;
}

export interface WsInningsSummaryEvent {
    type: 'innings_summary';
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    summary: string;
    highlights: string[];
}

export interface WsMatchResetEvent {
    type: 'match_reset';
    matchId: string;
    previousCycle: number;
    newCycle: number;
    match: MatchMeta;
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

export interface WsLeaderboardEvent {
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

export type WsServerEvent =
    | WsBallEvent
    | WsCommentaryEvent
    | WsChatEvent
    | WsChatDeletedEvent
    | WsChatReactionEvent
    | WsLeaderboardEvent
    | WsInningsSummaryEvent
    | WsMatchResetEvent;