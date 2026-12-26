import { z } from 'zod';

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;

export const createPredictionSchema = z.object({
    innings: z.coerce
        .number()
        .int('innings must be an integer')
        .refine((val): val is 1 | 2 => val === 1 || val === 2, {
            message: 'innings must be 1 or 2',
        }),
    over: z.coerce
        .number()
        .int('over must be an integer')
        .min(1, 'over must be at least 1'),
    bucket: z.enum(PREDICTION_BUCKETS, {
        error: 'bucket must be one of: 0-5, 6-10, 11+',
    }),
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;