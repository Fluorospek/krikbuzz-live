import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env';
import { checkPostgres } from './db/pool';
import { checkRedis } from './db/redis';
import { ZodError } from 'zod';
import { authRouter } from './modules/auth/auth.routes';
import { AppError } from './utils/errors';
import { matchRouter } from './modules/cricket/match.routes';
import { predictionsRouter } from './modules/predictions/predictions.routes';
import { chatRouter } from './modules/chat/chat.routes';
import { aiRouter } from './modules/ai/ai.routes';

export const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(
    cors({
        origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
        credentials: true,
    })
);
app.use(express.json({ limit: '100kb' }));

app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Instance-Id', env.INSTANCE_ID);
    next();
});

app.get('/api/health', async (_req: Request, res: Response) => {
    try {
        await Promise.all([checkPostgres(), checkRedis()]);
        res.status(200).json({ status: 'ok' });
    } catch (err) {
        console.error('Health check failed:', err);
        res.status(503).json({ status: 'error', message: 'Dependency unavailable' });
    }
});

app.use('/api/auth', authRouter);
app.use('/api/matches', matchRouter);
app.use('/api/matches', predictionsRouter);
app.use('/api/matches', chatRouter);
app.use('/api/matches', aiRouter);

app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
        res.status(400).json({
            error: 'Validation failed',
            details: err.issues.map((issue) => ({
                path: issue.path.join('.'),
                message: issue.message,
            })),
        });
        return;
    }

    if (err instanceof AppError) {
        if (
            err.statusCode === 429 &&
            err.details &&
            typeof (err.details as { retryAfterSeconds?: unknown }).retryAfterSeconds === 'number'
        ) {
            res.setHeader(
                'Retry-After',
                String((err.details as { retryAfterSeconds: number }).retryAfterSeconds)
            );
        }

        res.status(err.statusCode).json({
            error: err.message,
            ...(err.details !== undefined ? { details: err.details } : {}),
        });
        return;
    }

    console.error('Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
});