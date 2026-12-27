import {
    consumeSlidingWindowRateLimit,
    type RateLimitResult,
} from '../../utils/rateLimit';

export type { RateLimitResult };

export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export async function consumeChatRateLimit(
    matchId: string,
    userId: string
): Promise<RateLimitResult> {
    return consumeSlidingWindowRateLimit({
        key: `krikbuzz:rl:chat:${matchId}:${userId}`,
        maxRequests: CHAT_RATE_LIMIT_MAX,
        windowMs: CHAT_RATE_LIMIT_WINDOW_MS,
    });
}