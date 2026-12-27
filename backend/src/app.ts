import fs from 'fs';
import path from 'path';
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
app.use(
    helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", 'data:', 'blob:'],
                connectSrc: ["'self'", 'ws:', 'wss:'],
                fontSrc: ["'self'", 'data:'],
            },
        },
    })
);
app.use(
    cors({
        origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
        credentials: true,
        exposedHeaders: [
            'Retry-After',
            'X-RateLimit-Limit',
            'X-RateLimit-Remaining',
            'X-RateLimit-Reset',
        ],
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

// Keep unknown API endpoints strictly JSON 404 (never return SPA index.html for /api/*)
app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
});

function resolveClientDistDir(): string | null {
    const candidates = [
        path.resolve(process.cwd(), 'public'), // Production Docker container (/app/public)
        path.resolve(__dirname, '../../frontend/dist'), // Local run from backend/src or backend/dist
        path.resolve(process.cwd(), '../frontend/dist'), // Fallback relative to backend/
    ];

    return (
        candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ?? null
    );
}

const clientDistDir = resolveClientDistDir();

if (clientDistDir) {
    console.log(`[Web] Serving static SPA bundle from ${clientDistDir}`);

    app.use(
        express.static(clientDistDir, {
            index: false,
            maxAge: '7d',
            setHeaders: (res, filePath) => {
                if (filePath.endsWith('.html')) {
                    res.setHeader('Cache-Control', 'no-cache');
                }
            },
        })
    );

    app.get('/{*splat}', (req: Request, res: Response, next: NextFunction) => {
        if (req.path === '/ws' || req.path.startsWith('/ws/')) {
            return next();
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(clientDistDir, 'index.html'));
    });
}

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
        if (err.statusCode === 429 && err.details && typeof err.details === 'object') {
            const d = err.details as {
                retryAfterSeconds?: unknown;
                limit?: unknown;
                remaining?: unknown;
                resetAtEpochSec?: unknown;
            };
            if (typeof d.retryAfterSeconds === 'number') {
                res.setHeader('Retry-After', String(d.retryAfterSeconds));
            }
            if (typeof d.limit === 'number') {
                res.setHeader('X-RateLimit-Limit', String(d.limit));
            }
            if (typeof d.remaining === 'number') {
                res.setHeader('X-RateLimit-Remaining', String(d.remaining));
            }
            if (typeof d.resetAtEpochSec === 'number') {
                res.setHeader('X-RateLimit-Reset', String(d.resetAtEpochSec));
            }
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