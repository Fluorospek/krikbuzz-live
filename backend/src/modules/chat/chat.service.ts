import { pool } from '../../db/pool';
import { AuthUser, UserRole } from '../../types/express';
import { AppError } from '../../utils/errors';
import { getMatchMeta } from '../cricket/match.service';
import { publishMatchEvent } from '../realtime/realtime.bridge';
import {
    ChatReactionEmoji,
    ChatReactionSummary,
    ChatReplyPreview,
} from '../realtime/ws.types';
import {
    ChatRateLimitResult,
    CHAT_DUPLICATE_WINDOW_SEC,
    checkDuplicateChatMessage,
    clearChatMute,
    consumeChatRateLimit,
    consumeReactionRateLimit,
    getActiveChatMute,
    recordAcceptedChatMessage,
    recordModerationStrike,
    setChatMute,
} from './chat.ratelimit';
import {
    CreateChatMessageInput,
    CreateMuteInput,
    ListChatQuery,
} from './chat.schema';
import {
    moderateChatMessage,
    normalizeChatForComparison,
} from '../ai/moderation.service';

interface ChatRow {
    id: string;
    match_id: string;
    user_id: string;
    user_name: string;
    user_role: UserRole;
    text: string;
    created_at: Date;
    deleted_at?: Date | null;
    reply_to_id: string | null;
    reply_user_name: string | null;
    reply_text: string | null;
    reply_deleted_at: Date | null;
}

interface ReactionRow {
    message_id: string;
    emoji: ChatReactionEmoji;
    count: number;
    reacted_by_me: boolean;
}

export interface ChatMessageRecord {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    userRole: UserRole;
    text: string;
    createdAt: string;
    replyTo: ChatReplyPreview | null;
    reactions: ChatReactionSummary[];
}

export interface ListChatResult {
    messages: ChatMessageRecord[];
    hasMore: boolean;
    oldestId: string | null;
    newestId: string | null;
}

export interface PostChatResult {
    message: ChatMessageRecord;
    rateLimit: ChatRateLimitResult | null;
    replayed: boolean;
}

export interface ToggleReactionResult {
    messageId: string;
    emoji: ChatReactionEmoji;
    reacted: boolean;
    reactions: ChatReactionSummary[];
    rateLimit: ChatRateLimitResult;
}

const REPLY_PREVIEW_MAX_LEN = 120;

function truncatePreview(text: string): string {
    if (text.length <= REPLY_PREVIEW_MAX_LEN) return text;
    return `${text.slice(0, REPLY_PREVIEW_MAX_LEN - 1).trimEnd()}…`;
}

function buildReplyPreview(row: ChatRow): ChatReplyPreview | null {
    if (!row.reply_to_id) return null;
    const isDeleted = Boolean(row.reply_deleted_at) || row.reply_text === null;
    return {
        id: String(row.reply_to_id),
        userName: row.reply_user_name ?? 'Fan',
        textPreview: isDeleted ? '' : truncatePreview(row.reply_text ?? ''),
        isDeleted,
    };
}

function mapChatRow(
    row: ChatRow,
    reactions: ChatReactionSummary[] = []
): ChatMessageRecord {
    return {
        id: String(row.id),
        matchId: row.match_id,
        userId: row.user_id,
        userName: row.user_name,
        userRole: row.user_role,
        text: row.text,
        createdAt: row.created_at.toISOString(),
        replyTo: buildReplyPreview(row),
        reactions,
    };
}

async function loadReactionsByMessageIds(
    messageIds: string[],
    viewerUserId?: string
): Promise<Map<string, ChatReactionSummary[]>> {
    const map = new Map<string, ChatReactionSummary[]>();
    if (messageIds.length === 0) return map;

    const res = await pool.query<ReactionRow>(
        `SELECT
            message_id::text AS message_id,
            emoji,
            COUNT(*)::int AS count,
            CASE
                WHEN $2::uuid IS NULL THEN FALSE
                ELSE BOOL_OR(user_id = $2::uuid)
            END AS reacted_by_me
        FROM chat_reactions
        WHERE message_id = ANY($1::bigint[])
        GROUP BY message_id, emoji
        ORDER BY MIN(created_at) ASC, emoji ASC`,
        [messageIds, viewerUserId ?? null]
    );

    for (const row of res.rows) {
        const list = map.get(row.message_id) ?? [];
        list.push({
            emoji: row.emoji,
            count: row.count,
            reactedByMe: Boolean(row.reacted_by_me),
        });
        map.set(row.message_id, list);
    }

    return map;
}

const SELECT_CHAT_COLUMNS = `
    cm.id,
    cm.match_id,
    cm.user_id,
    u.name AS user_name,
    u.role AS user_role,
    cm.text,
    cm.created_at,
    cm.deleted_at,
    cm.reply_to_id,
    pu.name AS reply_user_name,
    parent.text AS reply_text,
    parent.deleted_at AS reply_deleted_at
`;

async function findByClientMessageId(
    matchId: string,
    userId: string,
    clientMessageId: string
): Promise<ChatRow | null> {
    const res = await pool.query<ChatRow>(
        `SELECT ${SELECT_CHAT_COLUMNS}
        FROM chat_messages cm
        JOIN users u ON u.id = cm.user_id
        LEFT JOIN chat_messages parent ON parent.id = cm.reply_to_id
        LEFT JOIN users pu ON pu.id = parent.user_id
        WHERE cm.match_id = $1
          AND cm.user_id = $2
          AND cm.client_msg_id = $3
        LIMIT 1`,
        [matchId, userId, clientMessageId]
    );
    return res.rows[0] ?? null;
}

export async function listRecentChatMessages(
    matchId: string,
    query: ListChatQuery,
    viewerUserId?: string
): Promise<ListChatResult> {
    await getMatchMeta(matchId);

    const { limit, beforeId, afterId } = query;
    const fetchLimit = limit + 1;
    let rows: ChatRow[];
    let hasMore: boolean;

    if (afterId) {
        const res = await pool.query<ChatRow>(
            `SELECT ${SELECT_CHAT_COLUMNS}
            FROM chat_messages cm
            JOIN users u ON u.id = cm.user_id
            LEFT JOIN chat_messages parent ON parent.id = cm.reply_to_id
            LEFT JOIN users pu ON pu.id = parent.user_id
            WHERE cm.match_id = $1
              AND cm.deleted_at IS NULL
              AND cm.id > $2::bigint
            ORDER BY cm.id ASC
            LIMIT $3`,
            [matchId, afterId, fetchLimit]
        );
        hasMore = res.rows.length > limit;
        rows = hasMore ? res.rows.slice(0, limit) : res.rows;
    } else if (beforeId) {
        const res = await pool.query<ChatRow>(
            `SELECT ${SELECT_CHAT_COLUMNS}
            FROM chat_messages cm
            JOIN users u ON u.id = cm.user_id
            LEFT JOIN chat_messages parent ON parent.id = cm.reply_to_id
            LEFT JOIN users pu ON pu.id = parent.user_id
            WHERE cm.match_id = $1
              AND cm.deleted_at IS NULL
              AND cm.id < $2::bigint
            ORDER BY cm.id DESC
            LIMIT $3`,
            [matchId, beforeId, fetchLimit]
        );
        hasMore = res.rows.length > limit;
        rows = (hasMore ? res.rows.slice(0, limit) : res.rows).reverse();
    } else {
        const res = await pool.query<ChatRow>(
            `SELECT ${SELECT_CHAT_COLUMNS}
            FROM chat_messages cm
            JOIN users u ON u.id = cm.user_id
            LEFT JOIN chat_messages parent ON parent.id = cm.reply_to_id
            LEFT JOIN users pu ON pu.id = parent.user_id
            WHERE cm.match_id = $1
              AND cm.deleted_at IS NULL
            ORDER BY cm.id DESC
            LIMIT $2`,
            [matchId, fetchLimit]
        );
        hasMore = res.rows.length > limit;
        rows = (hasMore ? res.rows.slice(0, limit) : res.rows).reverse();
    }

    const reactionsMap = await loadReactionsByMessageIds(
        rows.map((r) => String(r.id)),
        viewerUserId
    );
    const messages = rows.map((row) =>
        mapChatRow(row, reactionsMap.get(String(row.id)) ?? [])
    );

    return {
        messages,
        hasMore,
        oldestId: messages.length > 0 ? messages[0].id : null,
        newestId: messages.length > 0 ? messages[messages.length - 1].id : null,
    };
}

export async function postChatMessage(
    matchId: string,
    user: AuthUser,
    input: CreateChatMessageInput
): Promise<PostChatResult> {
    const { text, clientMessageId, replyToId } = input;

    // 1. Validate match exists before consuming quota
    await getMatchMeta(matchId);

    // 2. Idempotent replay lookup before consuming rate-limit quota
    if (clientMessageId) {
        const existing = await findByClientMessageId(matchId, user.id, clientMessageId);
        if (existing) {
            if (existing.deleted_at) {
                throw new AppError(410, 'This message was removed by an admin.');
            }
            const reactionsMap = await loadReactionsByMessageIds(
                [String(existing.id)],
                user.id
            );
            return {
                message: mapChatRow(
                    existing,
                    reactionsMap.get(String(existing.id)) ?? []
                ),
                rateLimit: null,
                replayed: true,
            };
        }
    }

    // 3. Check active admin or moderation-strike mute (fail-closed 503 if Redis down)
    const mute = await getActiveChatMute(matchId, user.id);
    if (mute.muted) {
        const msg =
            mute.reason === 'moderation_cooldown'
                ? `You are temporarily muted for repeated moderation violations. Try again in ${mute.retryAfterSeconds}s.`
                : `You are muted in this match chat. Try again in ${mute.retryAfterSeconds}s.`;
        throw new AppError(429, msg, {
            reason: mute.reason === 'moderation_cooldown' ? 'moderation_cooldown' : 'muted',
            retryAfterMs: mute.retryAfterMs,
            retryAfterSeconds: mute.retryAfterSeconds,
            limit: 0,
            remaining: 0,
            resetAtEpochSec: Math.ceil((Date.now() + mute.retryAfterMs) / 1000),
        });
    }

    // 4. Enforce atomic 5-per-10s match + 15-per-10s global sliding window (fail-closed 503)
    const rateLimit = await consumeChatRateLimit(matchId, user.id);
    if (!rateLimit.allowed) {
        const retryAfterSeconds = Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000));
        const limitLabel =
            rateLimit.scope === 'global'
                ? `Global rate limit exceeded. Maximum ${rateLimit.limit} messages per 10 seconds across matches.`
                : `Rate limit exceeded. Maximum ${rateLimit.limit} messages per 10 seconds.`;
        throw new AppError(429, `${limitLabel} Try again in ${retryAfterSeconds}s.`, {
            reason: 'rate_limit',
            scope: rateLimit.scope,
            limit: rateLimit.limit,
            remaining: 0,
            retryAfterMs: rateLimit.retryAfterMs,
            retryAfterSeconds,
            resetAtEpochSec: rateLimit.resetAtEpochSec,
        });
    }

    // 5. Reject exact-duplicate normalized text within 15s (fail-closed 503)
    const normalizedText = normalizeChatForComparison(text);
    const dupCheck = await checkDuplicateChatMessage(matchId, user.id, normalizedText);
    if (dupCheck.duplicate) {
        throw new AppError(
            429,
            `Please avoid sending duplicate messages. Try again in ${dupCheck.retryAfterSeconds}s.`,
            {
                reason: 'duplicate_message',
                windowSeconds: CHAT_DUPLICATE_WINDOW_SEC,
                retryAfterMs: dupCheck.retryAfterMs,
                retryAfterSeconds: dupCheck.retryAfterSeconds,
                limit: rateLimit.limit,
                remaining: rateLimit.remaining,
                resetAtEpochSec: Math.ceil((Date.now() + dupCheck.retryAfterMs) / 1000),
            }
        );
    }

    // 6. Validate reply target belongs to this match and is not soft-deleted
    if (replyToId) {
        const parentRes = await pool.query<{ id: string }>(
            `SELECT id
            FROM chat_messages
            WHERE id = $1::bigint
              AND match_id = $2
              AND deleted_at IS NULL`,
            [replyToId, matchId]
        );
        if (parentRes.rowCount === 0) {
            throw new AppError(404, 'The message you are replying to was not found or was removed.');
        }
    }

    // 7. Synchronous 3-tier moderation (422 before DB insert or WS broadcast)
    const decision = await moderateChatMessage(text);
    if (!decision.allowed) {
        const strike = await recordModerationStrike(matchId, user.id);
        const message =
            strike.mutedForSeconds > 0
                ? `Message blocked by moderation: ${decision.reason} You have been temporarily muted for ${strike.mutedForSeconds}s.`
                : `Message blocked by moderation: ${decision.reason}`;
        throw new AppError(422, message, {
            category: decision.category,
            reason: decision.reason,
            source: decision.source,
            strikeCount: strike.strikeCount,
            ...(strike.mutedForSeconds > 0
                ? { mutedForSeconds: strike.mutedForSeconds }
                : {}),
        });
    }

    // 8. Persist accepted message via single CTE returning fresh user metadata + reply preview
    let row: ChatRow;
    try {
        const insertRes = await pool.query<ChatRow>(
            `WITH inserted AS (
                INSERT INTO chat_messages (match_id, user_id, text, client_msg_id, reply_to_id)
                VALUES ($1, $2, $3, $4, $5::bigint)
                RETURNING id, match_id, user_id, text, created_at, deleted_at, reply_to_id
            )
            SELECT
                i.id,
                i.match_id,
                i.user_id,
                u.name AS user_name,
                u.role AS user_role,
                i.text,
                i.created_at,
                i.deleted_at,
                i.reply_to_id,
                pu.name AS reply_user_name,
                parent.text AS reply_text,
                parent.deleted_at AS reply_deleted_at
            FROM inserted i
            JOIN users u ON u.id = i.user_id
            LEFT JOIN chat_messages parent ON parent.id = i.reply_to_id
            LEFT JOIN users pu ON pu.id = parent.user_id`,
            [matchId, user.id, text, clientMessageId ?? null, replyToId ?? null]
        );
        row = insertRes.rows[0];
    } catch (err) {
        const pgErr = err as { code?: string; constraint?: string };
        if (pgErr.code === '23505' && clientMessageId) {
            const existing = await findByClientMessageId(matchId, user.id, clientMessageId);
            if (existing && !existing.deleted_at) {
                const reactionsMap = await loadReactionsByMessageIds(
                    [String(existing.id)],
                    user.id
                );
                return {
                    message: mapChatRow(
                        existing,
                        reactionsMap.get(String(existing.id)) ?? []
                    ),
                    rateLimit,
                    replayed: true,
                };
            }
        }
        if (pgErr.code === '23503') {
            if (pgErr.constraint?.includes('reply_to_id')) {
                throw new AppError(404, 'The message you are replying to was not found.');
            }
            throw new AppError(401, 'Account no longer exists. Please sign in again.');
        }
        throw err;
    }

    const message = mapChatRow(row, []);

    // 9. Best-effort duplicate guard timestamp for accepted message
    await recordAcceptedChatMessage(matchId, user.id, normalizedText);

    // 10. Fan out across all instances via Redis Pub/Sub -> WebSocket hub
    await publishMatchEvent(matchId, {
        type: 'chat',
        matchId,
        message: {
            id: message.id,
            userId: message.userId,
            userName: message.userName,
            userRole: message.userRole,
            text: message.text,
            createdAt: message.createdAt,
            replyTo: message.replyTo,
            reactions: [],
        },
    });

    return { message, rateLimit, replayed: false };
}

export async function deleteChatMessageByAdmin(
    matchId: string,
    messageId: string,
    adminUser: AuthUser
): Promise<{ messageId: string }> {
    await getMatchMeta(matchId);

    const res = await pool.query<{ id: string }>(
        `UPDATE chat_messages
        SET deleted_at = NOW(), deleted_by = $3::uuid
        WHERE match_id = $1
          AND id = $2::bigint
          AND deleted_at IS NULL
        RETURNING id::text AS id`,
        [matchId, messageId, adminUser.id]
    );

    if (res.rowCount === 0) {
        throw new AppError(404, 'Chat message not found');
    }

    await publishMatchEvent(matchId, {
        type: 'chat_deleted',
        matchId,
        messageId: String(res.rows[0].id),
    });

    return { messageId: String(res.rows[0].id) };
}

export async function toggleChatReaction(
    matchId: string,
    messageId: string,
    user: AuthUser,
    emoji: ChatReactionEmoji
): Promise<ToggleReactionResult> {
    await getMatchMeta(matchId);

    const rateLimit = await consumeReactionRateLimit(matchId, user.id);
    if (!rateLimit.allowed) {
        const retryAfterSeconds = Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000));
        throw new AppError(
            429,
            `Too many reactions. Try again in ${retryAfterSeconds}s.`,
            {
                reason: 'reaction_rate_limit',
                limit: rateLimit.limit,
                remaining: 0,
                retryAfterMs: rateLimit.retryAfterMs,
                retryAfterSeconds,
                resetAtEpochSec: rateLimit.resetAtEpochSec,
            }
        );
    }

    const client = await pool.connect();
    let reacted = false;
    let reactions: ChatReactionSummary[] = [];

    try {
        await client.query('BEGIN');

        const msgCheck = await client.query<{ id: string }>(
            `SELECT id::text AS id
            FROM chat_messages
            WHERE id = $1::bigint
              AND match_id = $2
              AND deleted_at IS NULL`,
            [messageId, matchId]
        );
        if (msgCheck.rowCount === 0) {
            throw new AppError(404, 'Chat message not found');
        }

        const deleted = await client.query(
            `DELETE FROM chat_reactions
            WHERE message_id = $1::bigint
              AND user_id = $2::uuid
              AND emoji = $3`,
            [messageId, user.id, emoji]
        );

        if ((deleted.rowCount ?? 0) > 0) {
            reacted = false;
        } else {
            await client.query(
                `INSERT INTO chat_reactions (message_id, user_id, emoji)
                VALUES ($1::bigint, $2::uuid, $3)
                ON CONFLICT DO NOTHING`,
                [messageId, user.id, emoji]
            );
            reacted = true;
        }

        const countsRes = await client.query<ReactionRow>(
            `SELECT
                message_id::text AS message_id,
                emoji,
                COUNT(*)::int AS count,
                BOOL_OR(user_id = $2::uuid) AS reacted_by_me
            FROM chat_reactions
            WHERE message_id = $1::bigint
            GROUP BY message_id, emoji
            ORDER BY MIN(created_at) ASC, emoji ASC`,
            [messageId, user.id]
        );

        reactions = countsRes.rows.map((row) => ({
            emoji: row.emoji,
            count: row.count,
            reactedByMe: Boolean(row.reacted_by_me),
        }));

        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
    } finally {
        client.release();
    }

    await publishMatchEvent(matchId, {
        type: 'chat_reaction',
        matchId,
        messageId,
        reactions: reactions.map((r) => ({ emoji: r.emoji, count: r.count })),
    });

    return {
        messageId,
        emoji,
        reacted,
        reactions,
        rateLimit,
    };
}

export async function muteChatUserByAdmin(
    matchId: string,
    input: CreateMuteInput
): Promise<{ matchId: string; userId: string; durationSeconds: number; expiresAt: string }> {
    await getMatchMeta(matchId);

    const userCheck = await pool.query<{ id: string }>(
        `SELECT id FROM users WHERE id = $1::uuid`,
        [input.userId]
    );
    if (userCheck.rowCount === 0) {
        throw new AppError(404, 'User not found');
    }

    const { expiresAt } = await setChatMute(
        matchId,
        input.userId,
        input.durationSeconds,
        input.reason ? input.reason : 'admin_mute'
    );

    return {
        matchId,
        userId: input.userId,
        durationSeconds: input.durationSeconds,
        expiresAt,
    };
}

export async function unmuteChatUserByAdmin(
    matchId: string,
    userId: string
): Promise<{ matchId: string; userId: string; unmuted: true }> {
    await getMatchMeta(matchId);
    await clearChatMute(matchId, userId);
    return { matchId, userId, unmuted: true };
}
