import Redis from 'ioredis';
import { env } from '../config/env';

// Primary client: commands, simulator lease lock, rate limiting
export const redis = new Redis(env.REDIS_URL, {
    family: 0,
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
});

// Dedicated Pub/Sub publisher
export const redisPub = new Redis(env.REDIS_URL, {
    family: 0,
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
});

// Dedicated Pub/Sub subscriber (maxRetriesPerRequest: null prevents dropped resubscribes on blip)
export const redisSub = new Redis(env.REDIS_URL, {
    family: 0,
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
});

for (const [label, client] of [
    ['main', redis],
    ['pub', redisPub],
    ['sub', redisSub],
] as const) {
    client.on('error', (err) => {
        console.error(`[Redis:${label}] Connection error:`, err.message);
    });
}

export async function checkRedis(): Promise<void> {
    const pong = await redis.ping();
    if (pong !== 'PONG') {
        throw new Error(`Unexpected Redis PING response: ${pong}`);
    }
}

export async function closeAllRedis(): Promise<void> {
    await Promise.allSettled([redis.quit(), redisPub.quit(), redisSub.quit()]);
}