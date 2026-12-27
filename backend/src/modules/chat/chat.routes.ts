import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { optionalAuth, requireAuth, requireRole } from '../../middleware/auth';
import { markMatchActive } from '../ai/commentary.service';
import { matchParamsSchema } from '../cricket/match.schema';
import {
    createChatMessageSchema,
    createMuteSchema,
    listChatQuerySchema,
    messageParamsSchema,
    muteParamsSchema,
    toggleReactionSchema,
} from './chat.schema';
import {
    deleteChatMessageByAdmin,
    listRecentChatMessages,
    muteChatUserByAdmin,
    postChatMessage,
    toggleChatReaction,
    unmuteChatUserByAdmin,
} from './chat.service';

export const chatRouter = Router();

// GET /api/matches/:id/chat — recent or cursor-paginated chat history (optionalAuth enriches reactedByMe)
chatRouter.get(
    '/:id/chat',
    optionalAuth,
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const query = listChatQuerySchema.parse(req.query);
        markMatchActive(id);

        const result = await listRecentChatMessages(id, query, req.user?.id);
        res.status(200).json({ matchId: id, ...result });
    })
);

// POST /api/matches/:id/chat — authenticated, rate-limited (5/10s match, 15/10s global), moderated, realtime broadcast
chatRouter.post(
    '/:id/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const input = createChatMessageSchema.parse(req.body);
        markMatchActive(id);

        const { message, rateLimit, replayed } = await postChatMessage(
            id,
            req.user!,
            input
        );

        if (rateLimit) {
            res.setHeader('X-RateLimit-Limit', String(rateLimit.limit));
            res.setHeader('X-RateLimit-Remaining', String(rateLimit.remaining));
            res.setHeader('X-RateLimit-Reset', String(rateLimit.resetAtEpochSec));
        }

        res.status(replayed ? 200 : 201).json({ message });
    })
);

// POST /api/matches/:id/chat/mutes — admin-only temporary chat mute
chatRouter.post(
    '/:id/chat/mutes',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const input = createMuteSchema.parse(req.body);
        const result = await muteChatUserByAdmin(id, input);
        res.status(200).json(result);
    })
);

// DELETE /api/matches/:id/chat/mutes/:userId — admin-only unmute
chatRouter.delete(
    '/:id/chat/mutes/:userId',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
        const { id, userId } = muteParamsSchema.parse(req.params);
        const result = await unmuteChatUserByAdmin(id, userId);
        res.status(200).json(result);
    })
);

// POST /api/matches/:id/chat/:messageId/reactions — toggle an emoji reaction
chatRouter.post(
    '/:id/chat/:messageId/reactions',
    requireAuth,
    asyncHandler(async (req, res) => {
        const { id, messageId } = messageParamsSchema.parse(req.params);
        const { emoji } = toggleReactionSchema.parse(req.body);

        const { reacted, reactions, rateLimit } = await toggleChatReaction(
            id,
            messageId,
            req.user!,
            emoji
        );

        res.setHeader('X-RateLimit-Limit', String(rateLimit.limit));
        res.setHeader('X-RateLimit-Remaining', String(rateLimit.remaining));
        res.setHeader('X-RateLimit-Reset', String(rateLimit.resetAtEpochSec));

        res.status(200).json({ messageId, emoji, reacted, reactions });
    })
);

// DELETE /api/matches/:id/chat/:messageId — admin-only soft-delete
chatRouter.delete(
    '/:id/chat/:messageId',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
        const { id, messageId } = messageParamsSchema.parse(req.params);
        const { messageId: deletedId } = await deleteChatMessageByAdmin(
            id,
            messageId,
            req.user!
        );
        res.status(200).json({ deleted: true, messageId: deletedId });
    })
);
