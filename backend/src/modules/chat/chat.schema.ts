import { z } from 'zod';

export const createChatMessageSchema = z.object({
    text: z
        .string()
        .trim()
        .min(1, 'Message text cannot be empty')
        .max(500, 'Message cannot exceed 500 characters'),
});

export const listChatQuerySchema = z.object({
    limit: z.coerce
        .number()
        .int('limit must be an integer')
        .min(1, 'limit must be at least 1')
        .max(100, 'limit cannot exceed 100')
        .default(50),
});

export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;