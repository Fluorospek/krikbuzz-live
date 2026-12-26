import { cricketEvents } from '../cricket/cricket.events';
import { wsHub } from './ws.hub';
import { WsServerEvent } from './ws.types';

let initialized = false;
const unsubscribers: Array<() => void> = [];

export function publishMatchEvent(matchId: string, event: WsServerEvent): void {
    wsHub.broadcastToMatch(matchId, event);
}

export function initRealtimeBridge(): void {
    if (initialized) return;
    initialized = true;

    unsubscribers.push(
        cricketEvents.on('ball_recorded', ({ matchId, cycleNumber, ball, scoreboard }) => {
            publishMatchEvent(matchId, {
                type: 'ball',
                matchId,
                seq: ball.seq,
                cycleNumber,
                ball,
                scoreboard,
            });
        })
    );

    unsubscribers.push(
        cricketEvents.on('match_reset', ({ matchId, previousCycle, newCycle, match }) => {
            publishMatchEvent(matchId, {
                type: 'match_reset',
                matchId,
                previousCycle,
                newCycle,
                match,
            });
        })
    );

    console.log('[Realtime] Domain event bridge initialized');
}

export function shutdownRealtimeBridge(): void {
    for (const off of unsubscribers) {
        off();
    }
    unsubscribers.length = 0;
    initialized = false;
}