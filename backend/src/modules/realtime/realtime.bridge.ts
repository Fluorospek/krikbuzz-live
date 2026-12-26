import { env } from '../../config/env';
import { redisPub, redisSub } from '../../db/redis';
import { cricketEvents } from '../cricket/cricket.events';
import { wsHub } from './ws.hub';
import { WsServerEvent } from './ws.types';

const MATCH_CHANNEL_PATTERN = 'match:*:events';

interface PubSubEnvelope {
    originInstanceId: string;
    matchId: string;
    event: WsServerEvent;
}

let initialized = false;
const unsubscribers: Array<() => void> = [];

function getMatchChannel(matchId: string): string {
    return `match:${matchId}:events`;
}

function handlePatternMessage(
    _pattern: string,
    _channel: string,
    rawMessage: string
): void {
    try {
        const envelope = JSON.parse(rawMessage) as PubSubEnvelope;
        if (!envelope || !envelope.matchId || !envelope.event) {
            return;
        }

        // Local sockets already received this event via the fast path
        if (envelope.originInstanceId === env.INSTANCE_ID) {
            return;
        }

        wsHub.broadcastToMatch(envelope.matchId, envelope.event);
    } catch (err) {
        console.error('[Realtime] Failed to process Redis Pub/Sub message:', err);
    }
}

export async function publishMatchEvent(
    matchId: string,
    event: WsServerEvent
): Promise<void> {
    // 1. Immediate sub-millisecond fan-out to sockets connected to this instance
    wsHub.broadcastToMatch(matchId, event);

    // 2. Publish to Redis so all peer instances fan out to their own sockets
    const envelope: PubSubEnvelope = {
        originInstanceId: env.INSTANCE_ID,
        matchId,
        event,
    };

    try {
        await redisPub.publish(getMatchChannel(matchId), JSON.stringify(envelope));
    } catch (err) {
        console.error(
            `[Realtime] Redis publish failed for match "${matchId}" (${event.type}):`,
            err
        );
    }
}

export async function initRealtimeBridge(): Promise<void> {
    if (initialized) return;
    initialized = true;

    redisSub.on('pmessage', handlePatternMessage);
    await redisSub.psubscribe(MATCH_CHANNEL_PATTERN);

    unsubscribers.push(
        cricketEvents.on('ball_recorded', ({ matchId, cycleNumber, ball, scoreboard }) => {
            void publishMatchEvent(matchId, {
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
            void publishMatchEvent(matchId, {
                type: 'match_reset',
                matchId,
                previousCycle,
                newCycle,
                match,
            });
        })
    );

    console.log(
        `[Realtime] Redis Pub/Sub bridge subscribed to "${MATCH_CHANNEL_PATTERN}" (instance=${env.INSTANCE_ID})`
    );
}

export async function shutdownRealtimeBridge(): Promise<void> {
    for (const off of unsubscribers) {
        off();
    }
    unsubscribers.length = 0;

    if (!initialized) return;
    initialized = false;

    redisSub.off('pmessage', handlePatternMessage);
    try {
        await redisSub.punsubscribe(MATCH_CHANNEL_PATTERN);
    } catch (err) {
        console.error('[Realtime] Failed to punsubscribe cleanly:', err);
    }
}