import crypto from 'crypto';
import { redis } from '../../db/redis';
import { AppError } from '../../utils/errors';

export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export const CHAT_GLOBAL_RATE_LIMIT_MAX = 15;
export const CHAT_GLOBAL_RATE_LIMIT_WINDOW_MS = 10_000;

export const CHAT_REACTION_RATE_LIMIT_MAX = 20;
export const CHAT_REACTION_RATE_LIMIT_WINDOW_MS = 10_000;

export const CHAT_DUPLICATE_WINDOW_SEC = 15;

export const CHAT_MODERATION_STRIKE_LIMIT = 3;
export const CHAT_MODERATION_STRIKE_WINDOW_MS = 60_000;
export const CHAT_STRIKE_MUTE_SEC = 60;

export interface ChatRateLimitResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    retryAfterMs: number;
    resetAtEpochSec: number;
    scope: 'match' | 'global' | 'reaction';
}

export interface ChatMuteState {
    muted: boolean;
    retryAfterMs: number;
    retryAfterSeconds: number;
    reason: string;
}

export interface StrikeResult {
    strikeCount: number;
    mutedForSeconds: number;
}

// Atomic dual sliding-window limiter (match + global user cap) using Redis server TIME
const DUAL_SLIDING_WINDOW_LUA = `
local matchKey = KEYS[1]
local globalKey = KEYS[2]
local matchWindowMs = tonumber(ARGV[1])
local matchMax = tonumber(ARGV[2])
local globalWindowMs = tonumber(ARGV[3])
local globalMax = tonumber(ARGV[4])
local uniqueToken = ARGV[5]

local timeParts = redis.call('TIME')
local nowMs = (tonumber(timeParts[1]) * 1000) + math.floor(tonumber(timeParts[2]) / 1000)

redis.call('ZREMRANGEBYSCORE', matchKey, '-inf', nowMs - matchWindowMs)
redis.call('ZREMRANGEBYSCORE', globalKey, '-inf', nowMs - globalWindowMs)

local matchCount = redis.call('ZCARD', matchKey)
if matchCount >= matchMax then
    local oldest = redis.call('ZRANGE', matchKey, 0, 0, 'WITHSCORES')
    local oldestTs = tonumber(oldest[2]) or nowMs
    local retryAfterMs = math.max(1, (oldestTs + matchWindowMs) - nowMs)
    return { 0, 0, retryAfterMs, 1, nowMs }
end

local globalCount = redis.call('ZCARD', globalKey)
if globalCount >= globalMax then
    local oldest = redis.call('ZRANGE', globalKey, 0, 0, 'WITHSCORES')
    local oldestTs = tonumber(oldest[2]) or nowMs
    local retryAfterMs = math.max(1, (oldestTs + globalWindowMs) - nowMs)
    return { 0, 0, retryAfterMs, 2, nowMs }
end

local member = nowMs .. ':' .. uniqueToken
redis.call('ZADD', matchKey, nowMs, member)
redis.call('PEXPIRE', matchKey, matchWindowMs + 1000)
redis.call('ZADD', globalKey, nowMs, member)
redis.call('PEXPIRE', globalKey, globalWindowMs + 1000)

local remaining = matchMax - (matchCount + 1)
return { 1, remaining, 0, 1, nowMs }
`;

const SINGLE_SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local windowMs = tonumber(ARGV[1])
local maxRequests = tonumber(ARGV[2])
local uniqueToken = ARGV[3]

local timeParts = redis.call('TIME')
local nowMs = (tonumber(timeParts[1]) * 1000) + math.floor(tonumber(timeParts[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs - windowMs)

local count = redis.call('ZCARD', key)
if count >= maxRequests then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local oldestTs = tonumber(oldest[2]) or nowMs
    local retryAfterMs = math.max(1, (oldestTs + windowMs) - nowMs)
    return { 0, 0, retryAfterMs, nowMs }
end

redis.call('ZADD', key, nowMs, nowMs .. ':' .. uniqueToken)
redis.call('PEXPIRE', key, windowMs + 1000)
return { 1, maxRequests - (count + 1), 0, nowMs }
`;

const MODERATION_STRIKE_LUA = `
local strikeKey = KEYS[1]
local muteKey = KEYS[2]
local windowMs = tonumber(ARGV[1])
local threshold = tonumber(ARGV[2])
local muteSec = tonumber(ARGV[3])
local uniqueToken = ARGV[4]

local timeParts = redis.call('TIME')
local nowMs = (tonumber(timeParts[1]) * 1000) + math.floor(tonumber(timeParts[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', strikeKey, '-inf', nowMs - windowMs)

redis.call('ZADD', strikeKey, nowMs, nowMs .. ':' .. uniqueToken)
redis.call('PEXPIRE', strikeKey, windowMs + 1000)

local count = redis.call('ZCARD', strikeKey)
if count >= threshold then
    redis.call('SET', muteKey, 'moderation_cooldown', 'EX', muteSec)
    redis.call('DEL', strikeKey)
    return { count, muteSec }
end

return { count, 0 }
`;

function muteKey(matchId: string, userId: string): string {
    return `krikbuzz:mute:chat:${matchId}:${userId}`;
}

function strikeKey(matchId: string, userId: string): string {
    return `krikbuzz:strike:chat:${matchId}:${userId}`;
}

function duplicateKey(matchId: string, userId: string, normalizedText: string): string {
    const hash = crypto.createHash('sha256').update(normalizedText).digest('hex');
    return `krikbuzz:dup:chat:${matchId}:${userId}:${hash}`;
}

function throwRedisUnavailable(context: string, err: unknown): never {
    console.error(
        `[ChatRateLimit] Redis unavailable during ${context}:`,
        err instanceof Error ? err.message : err
    );
    throw new AppError(
        503,
        'Chat service is temporarily unavailable while verifying rate limits. Please try again shortly.'
    );
}

export async function consumeChatRateLimit(
    matchId: string,
    userId: string
): Promise<ChatRateLimitResult> {
    const uniqueToken = crypto.randomUUID();

    try {
        const raw = (await redis.eval(
            DUAL_SLIDING_WINDOW_LUA,
            2,
            `krikbuzz:rl:chat:${matchId}:${userId}`,
            `krikbuzz:rl:chat:global:${userId}`,
            String(CHAT_RATE_LIMIT_WINDOW_MS),
            String(CHAT_RATE_LIMIT_MAX),
            String(CHAT_GLOBAL_RATE_LIMIT_WINDOW_MS),
            String(CHAT_GLOBAL_RATE_LIMIT_MAX),
            uniqueToken
        )) as [number, number, number, number, number];

        const allowed = Number(raw[0]) === 1;
        const remaining = Number(raw[1]);
        const retryAfterMs = Number(raw[2]);
        const scope = Number(raw[3]) === 2 ? 'global' : 'match';
        const nowMs = Number(raw[4]);
        const limit = scope === 'global' ? CHAT_GLOBAL_RATE_LIMIT_MAX : CHAT_RATE_LIMIT_MAX;
        const windowMs =
            scope === 'global' ? CHAT_GLOBAL_RATE_LIMIT_WINDOW_MS : CHAT_RATE_LIMIT_WINDOW_MS;

        return {
            allowed,
            limit,
            remaining,
            retryAfterMs,
            resetAtEpochSec: Math.ceil((nowMs + (allowed ? windowMs : retryAfterMs)) / 1000),
            scope,
        };
    } catch (err) {
        throwRedisUnavailable('rate limit check', err);
    }
}

export async function consumeReactionRateLimit(
    matchId: string,
    userId: string
): Promise<ChatRateLimitResult> {
    const uniqueToken = crypto.randomUUID();

    try {
        const raw = (await redis.eval(
            SINGLE_SLIDING_WINDOW_LUA,
            1,
            `krikbuzz:rl:chat:react:${matchId}:${userId}`,
            String(CHAT_REACTION_RATE_LIMIT_WINDOW_MS),
            String(CHAT_REACTION_RATE_LIMIT_MAX),
            uniqueToken
        )) as [number, number, number, number];

        const allowed = Number(raw[0]) === 1;
        const remaining = Number(raw[1]);
        const retryAfterMs = Number(raw[2]);
        const nowMs = Number(raw[3]);

        return {
            allowed,
            limit: CHAT_REACTION_RATE_LIMIT_MAX,
            remaining,
            retryAfterMs,
            resetAtEpochSec: Math.ceil(
                (nowMs + (allowed ? CHAT_REACTION_RATE_LIMIT_WINDOW_MS : retryAfterMs)) / 1000
            ),
            scope: 'reaction',
        };
    } catch (err) {
        throwRedisUnavailable('reaction rate limit check', err);
    }
}

export async function getActiveChatMute(
    matchId: string,
    userId: string
): Promise<ChatMuteState> {
    try {
        const key = muteKey(matchId, userId);
        const [reason, pttl] = await Promise.all([redis.get(key), redis.pttl(key)]);
        if (reason === null || pttl <= 0) {
            return { muted: false, retryAfterMs: 0, retryAfterSeconds: 0, reason: '' };
        }
        return {
            muted: true,
            retryAfterMs: pttl,
            retryAfterSeconds: Math.max(1, Math.ceil(pttl / 1000)),
            reason,
        };
    } catch (err) {
        throwRedisUnavailable('mute check', err);
    }
}

export async function setChatMute(
    matchId: string,
    userId: string,
    durationSeconds: number,
    reason = 'muted'
): Promise<{ expiresAt: string }> {
    try {
        await redis.set(muteKey(matchId, userId), reason, 'EX', durationSeconds);
        return {
            expiresAt: new Date(Date.now() + durationSeconds * 1000).toISOString(),
        };
    } catch (err) {
        throwRedisUnavailable('setting mute', err);
    }
}

export async function clearChatMute(matchId: string, userId: string): Promise<void> {
    try {
        await redis.del(muteKey(matchId, userId), strikeKey(matchId, userId));
    } catch (err) {
        throwRedisUnavailable('clearing mute', err);
    }
}

export async function checkDuplicateChatMessage(
    matchId: string,
    userId: string,
    normalizedText: string
): Promise<{ duplicate: boolean; retryAfterMs: number; retryAfterSeconds: number }> {
    try {
        const pttl = await redis.pttl(duplicateKey(matchId, userId, normalizedText));
        if (pttl > 0) {
            return {
                duplicate: true,
                retryAfterMs: pttl,
                retryAfterSeconds: Math.max(1, Math.ceil(pttl / 1000)),
            };
        }
        return { duplicate: false, retryAfterMs: 0, retryAfterSeconds: 0 };
    } catch (err) {
        throwRedisUnavailable('duplicate message check', err);
    }
}

export async function recordAcceptedChatMessage(
    matchId: string,
    userId: string,
    normalizedText: string
): Promise<void> {
    try {
        await redis.set(
            duplicateKey(matchId, userId, normalizedText),
            '1',
            'EX',
            CHAT_DUPLICATE_WINDOW_SEC
        );
    } catch (err) {
        // Post-commit best effort so an accepted message never returns an error
        console.warn('[ChatRateLimit] Failed to record duplicate-guard hash:', err);
    }
}

export async function recordModerationStrike(
    matchId: string,
    userId: string
): Promise<StrikeResult> {
    try {
        const raw = (await redis.eval(
            MODERATION_STRIKE_LUA,
            2,
            strikeKey(matchId, userId),
            muteKey(matchId, userId),
            String(CHAT_MODERATION_STRIKE_WINDOW_MS),
            String(CHAT_MODERATION_STRIKE_LIMIT),
            String(CHAT_STRIKE_MUTE_SEC),
            crypto.randomUUID()
        )) as [number, number];

        return {
            strikeCount: Number(raw[0]),
            mutedForSeconds: Number(raw[1]),
        };
    } catch (err) {
        // Best-effort strike recording so the 422 moderation block still reaches the client
        console.warn('[ChatRateLimit] Failed to record moderation strike:', err);
        return { strikeCount: 0, mutedForSeconds: 0 };
    }
}
