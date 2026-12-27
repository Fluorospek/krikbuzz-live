import { z } from 'zod';

export const CHAT_REACTION_EMOJIS = ['🔥', '👏', '😱', '😂', '🏏', '💔'] as const;

const INVISIBLE_OR_CTRL_RE =
    /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

export function sanitizeChatText(raw: string): string {
    return raw.replace(INVISIBLE_OR_CTRL_RE, '').replace(/\s+/g, ' ').trim();
}

const positiveBigIntStringSchema = z
    .string()
    .trim()
    .regex(/^[1-9]\d{0,18}$/, 'ID must be a positive integer string');

export const createChatMessageSchema = z.object({
    text: z
        .string()
        .transform(sanitizeChatText)
        .pipe(
            z
                .string()
                .min(1, 'Message text cannot be empty')
                .max(500, 'Message cannot exceed 500 characters')
        ),
    clientMessageId: z
        .string()
        .trim()
        .min(8, 'clientMessageId must be at least 8 characters')
        .max(64, 'clientMessageId cannot exceed 64 characters')
        .optional(),
    replyToId: positiveBigIntStringSchema.optional(),
});

export const listChatQuerySchema = z
    .object({
        limit: z.coerce
            .number()
            .int('limit must be an integer')
            .min(1, 'limit must be at least 1')
            .max(100, 'limit cannot exceed 100')
            .default(50),
        beforeId: positiveBigIntStringSchema.optional(),
        afterId: positiveBigIntStringSchema.optional(),
    })
    .refine((value) => !(value.beforeId && value.afterId), {
        message: 'Provide at most one of beforeId or afterId',
    });

export const messageParamsSchema = z.object({
    id: z.string().trim().min(1, 'id is required'),
    messageId: positiveBigIntStringSchema,
});

export const toggleReactionSchema = z.object({
    emoji: z.enum(CHAT_REACTION_EMOJIS),
});

export const createMuteSchema = z.object({
    userId: z.string().uuid('userId must be a valid UUID'),
    durationSeconds: z.coerce
        .number()
        .int('durationSeconds must be an integer')
        .min(60, 'durationSeconds must be at least 60')
        .max(86_400, 'durationSeconds cannot exceed 86400')
        .default(300),
    reason: z
        .string()
        .transform(sanitizeChatText)
        .pipe(z.string().max(200, 'reason cannot exceed 200 characters'))
        .optional(),
});

export const muteParamsSchema = z.object({
    id: z.string().trim().min(1, 'id is required'),
    userId: z.string().uuid('userId must be a valid UUID'),
});

export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;
export type ListChatQuery = z.infer<typeof listChatQuerySchema>;
export type CreateMuteInput = z.infer<typeof createMuteSchema>;
