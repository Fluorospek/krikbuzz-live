import Redis from 'ioredis';
import { env } from '../config/env';

export const redis = new Redis(env.REDIS_URL, {
    family: 0,
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
});

redis.on('error', (err) => {
    console.error('Redis connection error:', err.message);
});

export async function checkRedis(): Promise<void> {
    const pong = await redis.ping();
    if (pong !== 'PONG') {
        throw new Error(`Unexpected Redis PING response: ${pong}`);
    }
}