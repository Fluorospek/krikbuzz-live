import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { requireAuth, requireRole } from '../../middleware/auth';
import {
    ballsQuerySchema,
    matchParamsSchema,
    simulateBallSchema,
} from './match.schema';
import {
    getBallsSince,
    getMatchScoreboard,
    listMatchesWithScoreboards,
} from './match.service';
import { simulateAdminDelivery } from './simulator.service';
import { markMatchActive } from '../ai/commentary.service';
import { listInningsSummaries } from '../ai/summary.service';

export const matchRouter = Router();

// GET /api/matches — list all matches with live scoreboard snapshots
matchRouter.get(
    '/',
    asyncHandler(async (_req, res) => {
        markMatchActive('demo');
        const scoreboards = await listMatchesWithScoreboards();

        const matches = scoreboards.map((sb) => ({
            ...sb.match,
            score: {
                innings: sb.activeInnings.innings,
                battingTeam: sb.activeInnings.battingTeam,
                bowlingTeam: sb.activeInnings.bowlingTeam,
                runs: sb.activeInnings.runs,
                wickets: sb.activeInnings.wickets,
                overs: sb.activeInnings.overs,
                runRate: sb.activeInnings.runRate,
                targetRuns: sb.targetRuns,
            },
            scoreboard: sb,
        }));

        res.status(200).json({ matches });
    })
);

// GET /api/matches/:id — full live scoreboard, batters, bowlers, FOW & innings summaries
matchRouter.get(
    '/:id',
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        markMatchActive(id);
        const scoreboard = await getMatchScoreboard(id);
        const { summaries } = await listInningsSummaries(
            id,
            scoreboard.match.cycleNumber
        );
        res.status(200).json({
            ...scoreboard,
            inningsSummaries: summaries,
        });
    })
);

// GET /api/matches/:id/balls?since=<seq> — every delivery strictly after seq in order
matchRouter.get(
    '/:id/balls',
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        markMatchActive(id);
        const { since } = ballsQuerySchema.parse(req.query);
        const balls = await getBallsSince(id, since);
        res.status(200).json({ balls });
    })
);

// POST /api/matches/:id/simulate — admin only
matchRouter.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
        const { id } = matchParamsSchema.parse(req.params);
        const input = simulateBallSchema.parse(req.body ?? {});
        const result = await simulateAdminDelivery(id, input);
        res.status(201).json(result);
    })
);