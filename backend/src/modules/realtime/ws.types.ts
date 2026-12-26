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

export interface WsChatEvent {
    type: 'chat';
    matchId: string;
    message: {
        id: string;
        userId: string;
        userName: string;
        text: string;
        createdAt: string;
    };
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
    | WsLeaderboardEvent
    | WsInningsSummaryEvent
    | WsMatchResetEvent;