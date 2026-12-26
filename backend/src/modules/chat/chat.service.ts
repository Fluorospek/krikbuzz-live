import { pool } from '../../db/pool';
import { AuthUser } from '../../types/express';
import { AppError } from '../../utils/errors';
import { getMatchMeta } from '../cricket/match.service';
import { publishMatchEvent } from '../realtime/realtime.bridge';
import { consumeChatRateLimit, RateLimitResult } from './chat.ratelimit';
import { assertChatMessageAllowed } from '../ai/moderation.service';

interface ChatRow {
    id: string;
    match_id: string;
    user_id: string;
    user_name: string;
    text: string;
    created_at: Date;
}

export interface ChatMessageRecord {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    text: string;
    createdAt: string;
}

export interface PostChatResult {
    message: ChatMessageRecord;
    rateLimit: RateLimitResult;
}

function mapChatRow(row: ChatRow): ChatMessageRecord {
    return {
        id: String(row.id),
        matchId: row.match_id,
        userId: row.user_id,
        userName: row.user_name,
        text: row.text,
        createdAt: row.created_at.toISOString(),
    };
}

export async function listRecentChatMessages(
    matchId: string,
    limit = 50
): Promise<ChatMessageRecord[]> {
    await getMatchMeta(matchId);

    // Fetch the newest `limit` rows via index, then return them chronologically (oldest -> newest)
    const res = await pool.query<ChatRow>(
        `SELECT * FROM (
        SELECT
            cm.id,
            cm.match_id,
            cm.user_id,
            u.name AS user_name,
            cm.text,
            cm.created_at
        FROM chat_messages cm
        JOIN users u ON u.id = cm.user_id
        WHERE cm.match_id = $1
        ORDER BY cm.created_at DESC, cm.id DESC
        LIMIT $2
        ) recent
        ORDER BY recent.created_at ASC, recent.id ASC`,
        [matchId, limit]
    );

    return res.rows.map(mapChatRow);
}

export async function postChatMessage(
    matchId: string,
    user: AuthUser,
    text: string
): Promise<PostChatResult> {
    // 1. Validate match exists before consuming rate-limit quota
    await getMatchMeta(matchId);

    // 2. Enforce atomic 5-messages-per-10s sliding window
    const rateLimit = await consumeChatRateLimit(matchId, user.id);
    if (!rateLimit.allowed) {
        const retryAfterSeconds = Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000));
        throw new AppError(
            429,
            `Rate limit exceeded. Maximum ${rateLimit.limit} messages per 10 seconds. Try again in ${retryAfterSeconds}s.`,
            {
                retryAfterMs: rateLimit.retryAfterMs,
                retryAfterSeconds,
            }
        );
    }

    // 3. Synchronous AI moderation (throws HTTP 422 on abuse before DB insert or WS broadcast)
    await assertChatMessageAllowed(text);

    // 4. Persist accepted message to PostgreSQL
    const insertRes = await pool.query<{
        id: string;
        match_id: string;
        user_id: string;
        text: string;
        created_at: Date;
    }>(
        `INSERT INTO chat_messages (match_id, user_id, text)
        VALUES ($1, $2, $3)
        RETURNING id, match_id, user_id, text, created_at`,
        [matchId, user.id, text]
    );

    const row = insertRes.rows[0];
    const message: ChatMessageRecord = {
        id: String(row.id),
        matchId: row.match_id,
        userId: row.user_id,
        userName: user.name,
        text: row.text,
        createdAt: row.created_at.toISOString(),
    };

    // 5. Fan out across all instances via Redis Pub/Sub -> WebSocket hub
    await publishMatchEvent(matchId, {
        type: 'chat',
        matchId,
        message: {
            id: message.id,
            userId: message.userId,
            userName: message.userName,
            text: message.text,
            createdAt: message.createdAt,
        },
    });

    return { message, rateLimit };
}