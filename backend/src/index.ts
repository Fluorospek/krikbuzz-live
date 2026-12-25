import http from 'http';
import { app } from './app';
import { env } from './config/env';
import { pool } from './db/pool';
import { redis } from './db/redis';
import { runMigrations } from './db/migrate';
import { seedAdmin, seedDemoMatch } from './db/seed';
import { startDemoSimulator, stopDemoSimulator } from './modules/cricket/simulator.service';

const server = http.createServer(app);

async function bootstrap(): Promise<void> {
    await runMigrations();
    await seedAdmin();
    await seedDemoMatch();

    server.listen(env.PORT, '0.0.0.0', () => {
        console.log(`Krikbuzz Live server running on port ${env.PORT} (${env.NODE_ENV})`);
        startDemoSimulator();
    });
}

bootstrap().catch(async (err) => {
    console.error('Failed to start server:', err);
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(1);
});

async function shutdown(signal: string): Promise<void> {
    console.log(`${signal} received. Shutting down gracefully...`);
    stopDemoSimulator();
    server.close(async () => {
        try {
            await Promise.all([pool.end(), redis.quit()]);
            process.exit(0);
        } catch (err) {
            console.error('Error during shutdown:', err);
            process.exit(1);
        }
    });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));