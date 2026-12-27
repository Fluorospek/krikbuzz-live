import { z } from 'zod';

const askHistoryTurnSchema = z.object({
    question: z.string().trim().min(1).max(300),
    answer: z.string().trim().min(1).max(600),
});

export const askMatchSchema = z.object({
    question: z
        .string()
        .trim()
        .min(2, 'Question must be at least 2 characters')
        .max(300, 'Question cannot exceed 300 characters'),
    history: z.array(askHistoryTurnSchema).max(4).optional(),
});

export const summariesQuerySchema = z.object({
    cycle: z.coerce.number().int().min(1).optional(),
});

export type AskMatchInput = z.infer<typeof askMatchSchema>;
