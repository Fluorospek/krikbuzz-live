import crypto from 'crypto';
import { redis } from '../../db/redis';

export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export interface RateLimitResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    retryAfterMs: number;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local windowMs = tonumber(ARGV[1])
local maxRequests = tonumber(ARGV[2])
local uniqueToken = ARGV[3]

local timeParts = redis.call('TIME')
local nowMs = (tonumber(timeParts[1]) * 1000) + math.floor(tonumber(timeParts[2]) / 1000)
local windowStart = nowMs - windowMs

-- Drop timestamps older than the sliding window
redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)

local currentCount = redis.call('ZCARD', key)
if currentCount >= maxRequests then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local oldestTs = tonumber(oldest[2]) or nowMs
    local retryAfterMs = math.max(1, (oldestTs + windowMs) - nowMs)
    return { 0, 0, retryAfterMs }
end

redis.call('ZADD', key, nowMs, nowMs .. ':' .. uniqueToken)
redis.call('PEXPIRE', key, windowMs + 1000)

local remaining = maxRequests - (currentCount + 1)
return { 1, remaining, 0 }
`;

export async function consumeChatRateLimit(
    matchId: string,
    userId: string
): Promise<RateLimitResult> {
    const key = `krikbuzz:rl:chat:${matchId}:${userId}`;
    const uniqueToken = crypto.randomUUID();

    const raw = (await redis.eval(
        SLIDING_WINDOW_LUA,
        1,
        key,
        String(CHAT_RATE_LIMIT_WINDOW_MS),
        String(CHAT_RATE_LIMIT_MAX),
        uniqueToken
    )) as [number, number, number];

    return {
        allowed: Number(raw[0]) === 1,
        limit: CHAT_RATE_LIMIT_MAX,
        remaining: Number(raw[1]),
        retryAfterMs: Number(raw[2]),
    };
}