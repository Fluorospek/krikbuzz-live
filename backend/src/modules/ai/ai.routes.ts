import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { AppError } from '../../utils/errors';
import { consumeSlidingWindowRateLimit } from '../../utils/rateLimit';
import { requireAuth } from '../../middleware/auth';
import { getMatchMeta } from '../cricket/match.service';
import { askMatchSchema, summariesQuerySchema } from './ask.schema';
import { askMatchQuestion } from './ask.service';
import { listInningsSummaries } from './summary.service';
import { matchParamsSchema } from '../cricket/match.schema';

export const ASK_RATE_LIMIT_MAX = 20;
export const ASK_RATE_LIMIT_WINDOW_MS = 60_000;

export const aiRouter = Router();

// POST /api/matches/:id/ask — authenticated, rate-limited, SQL-grounded match Q&A (M6b)
aiRouter.post(
    '/:id/ask',
    requireAuth,
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const { question, history } = askMatchSchema.parse(req.body);

        // Validate match existence before consuming rate-limit quota
        await getMatchMeta(id);

        let rateLimit: Awaited<ReturnType<typeof consumeSlidingWindowRateLimit>> | null = null;
        try {
            rateLimit = await consumeSlidingWindowRateLimit({
                key: `krikbuzz:rl:ask:${id}:${req.user!.id}`,
                maxRequests: ASK_RATE_LIMIT_MAX,
                windowMs: ASK_RATE_LIMIT_WINDOW_MS,
            });
        } catch (err) {
            // Fail-open if Redis is transiently unreachable so Q&A degrades gracefully
            console.warn(`[AskMatch] Rate limiter unavailable for "${id}":`, err);
        }

        if (rateLimit) {
            if (!rateLimit.allowed) {
                const retryAfterSeconds = Math.max(
                    1,
                    Math.ceil(rateLimit.retryAfterMs / 1000)
                );
                throw new AppError(
                    429,
                    `Too many questions. Maximum ${rateLimit.limit} questions per minute. Try again in ${retryAfterSeconds}s.`,
                    {
                        retryAfterMs: rateLimit.retryAfterMs,
                        retryAfterSeconds,
                    }
                );
            }
            res.setHeader('X-RateLimit-Limit', String(rateLimit.limit));
            res.setHeader('X-RateLimit-Remaining', String(rateLimit.remaining));
        }

        const result = await askMatchQuestion(id, question, history);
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
