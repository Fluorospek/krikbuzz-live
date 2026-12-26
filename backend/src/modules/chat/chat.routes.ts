import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { requireAuth } from '../../middleware/auth';
import { createChatMessageSchema, listChatQuerySchema } from './chat.schema';
import { listRecentChatMessages, postChatMessage } from './chat.service';
import { matchParamsSchema } from '../cricket/match.schema';

export const chatRouter = Router();

// GET /api/matches/:id/chat — recent chat history for initial screen hydration
chatRouter.get(
    '/:id/chat',
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const { limit } = listChatQuerySchema.parse(req.query);
        const messages = await listRecentChatMessages(id, limit);
        res.status(200).json({ matchId: id, messages });
    })
);

// POST /api/matches/:id/chat — authenticated, rate-limited (5 msgs / 10s), realtime broadcast
chatRouter.post(
    '/:id/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const { text } = createChatMessageSchema.parse(req.body);
        const { message, rateLimit } = await postChatMessage(
            id,
            req.user!,
            text
        );

        res.setHeader('X-RateLimit-Limit', String(rateLimit.limit));
        res.setHeader('X-RateLimit-Remaining', String(rateLimit.remaining));
        res.status(201).json({ message });
    })
);