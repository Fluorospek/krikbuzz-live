import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { optionalAuth } from '../../middleware/auth';
import { askMatchSchema, summariesQuerySchema } from './ask.schema';
import { askMatchQuestion } from './ask.service';
import { listInningsSummaries } from './summary.service';
import { matchParamsSchema } from '../cricket/match.schema';

export const aiRouter = Router();

// POST /api/matches/:id/ask — SQL-grounded match Q&A (M6b)
aiRouter.post(
    '/:id/ask',
    optionalAuth,
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const { question } = askMatchSchema.parse(req.body);
        const result = await askMatchQuestion(id, question);
        res.status(200).json(result);
    })
);

// GET /api/matches/:id/summaries — persisted AI innings summaries with 3 highlights (G2)
aiRouter.get(
    '/:id/summaries',
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const { cycle } = summariesQuerySchema.parse(req.query);
        const data = await listInningsSummaries(id, cycle);
        res.status(200).json({
            matchId: id,
            ...data,
        });
    })
);