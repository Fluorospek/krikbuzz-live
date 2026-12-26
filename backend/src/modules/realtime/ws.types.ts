import { BallRecord, MatchMeta, MatchScoreboard } from '../cricket/cricket.types';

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

export type WsServerEvent =
    | WsBallEvent
    | WsCommentaryEvent
    | WsChatEvent
    | WsLeaderboardEvent
    | WsInningsSummaryEvent
    | WsMatchResetEvent;