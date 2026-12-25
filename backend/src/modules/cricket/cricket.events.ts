import { EventEmitter } from 'events';
import { BallRecord, MatchMeta, MatchScoreboard } from './cricket.types';

export type DeliverySource = 'simulator' | 'admin';

export interface BallRecordedEvent {
    matchId: string;
    cycleNumber: number;
    ball: BallRecord;
    scoreboard: MatchScoreboard;
    source: DeliverySource;
}

export interface OverCompletedEvent {
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    overNumber: number;
    runsInOver: number;
    legalBallsInOver: number;
}

export interface InningsCompletedEvent {
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    targetRuns: number | null;
    matchCompleted: boolean;
    resultText: string | null;
}

export interface MatchResetEvent {
    matchId: string;
    previousCycle: number;
    newCycle: number;
    match: MatchMeta;
}

export interface CricketEventMap {
    ball_recorded: BallRecordedEvent;
    over_completed: OverCompletedEvent;
    innings_completed: InningsCompletedEvent;
    match_reset: MatchResetEvent;
}

type EventKey = keyof CricketEventMap;

class CricketEventBus {
    private readonly emitter = new EventEmitter();

    constructor() {
        this.emitter.setMaxListeners(25);
    }

    emit<K extends EventKey>(event: K, payload: CricketEventMap[K]): void {
        this.emitter.emit(event, payload);
    }

    on<K extends EventKey>(
        event: K,
        listener: (payload: CricketEventMap[K]) => void | Promise<void>
    ): () => void {
        const safeListener = (payload: CricketEventMap[K]) => {
            Promise.resolve(listener(payload)).catch((err) => {
                console.error(`[CricketEventBus] Unhandled error in "${event}" listener:`, err);
            });
        };

        this.emitter.on(event, safeListener);
        return () => {
            this.emitter.off(event, safeListener);
        };
    }
}

export const cricketEvents = new CricketEventBus();