import { z } from 'zod';

export const matchParamsSchema = z.object({
    id: z.string().trim().min(1, 'id is required'),
});

export const ballsQuerySchema = z.object({
    since: z.coerce
        .number()
        .int('since must be an integer')
        .min(0, 'since must be 0 or greater')
        .default(0),
});

export const simulateBallSchema = z
    .object({
        runs: z.number().int().min(0).max(6).optional(),
        runsBatter: z.number().int().min(0).max(6).optional(),
        runsExtras: z.number().int().min(0).max(5).optional(),
        extraType: z.enum(['wide', 'noball', 'bye', 'legbye']).nullable().optional(),
        wicket: z.boolean().optional(),
        isWicket: z.boolean().optional(),
        wicketType: z
            .enum(['bowled', 'caught', 'lbw', 'runout', 'stumped'])
            .nullable()
            .optional(),
        dismissedBatter: z.string().trim().min(1).max(80).nullable().optional(),
        striker: z.string().trim().min(1).max(80).optional(),
        nonStriker: z.string().trim().min(1).max(80).optional(),
        bowler: z.string().trim().min(1).max(80).optional(),
    })
    .default({});

export type SimulateBallInput = z.infer<typeof simulateBallSchema>;