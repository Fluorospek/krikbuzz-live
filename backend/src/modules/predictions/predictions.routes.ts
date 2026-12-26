import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { optionalAuth, requireAuth } from '../../middleware/auth';
import { matchParamsSchema } from '../cricket/match.schema';
import { createPredictionSchema } from './predictions.schema';
import {
    createPrediction,
    getLeaderboard,
    getUserPredictions,
} from './predictions.service';

export const predictionsRouter = Router();

// POST /api/matches/:id/predictions — authenticated fan/admin prediction for an upcoming over
predictionsRouter.post(
    '/:id/predictions',
    requireAuth,
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const input = createPredictionSchema.parse(req.body);
        const prediction = await createPrediction(id, req.user!.id, input);
        res.status(201).json({ prediction });
    })
);

// GET /api/matches/:id/predictions — current user's predictions in the active match cycle
predictionsRouter.get(
    '/:id/predictions',
    requireAuth,
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const predictions = await getUserPredictions(id, req.user!.id);
        res.status(200).json({ predictions });
    })
);

// GET /api/matches/:id/leaderboard — public live leaderboard (+ myPredictions when authenticated)
predictionsRouter.get(
    '/:id/leaderboard',
    optionalAuth,
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const data = await getLeaderboard(id, req.user?.id);
        res.status(200).json(data);
    })
);