import http from 'http';
import { app } from './app';
import { env } from './config/env';
import { pool } from './db/pool';
import { redis } from './db/redis';
import { runMigrations } from './db/migrate';
import { seedAdmin, seedDemoMatch } from './db/seed';
import { startDemoSimulator, stopDemoSimulator } from './modules/cricket/simulator.service';
import { wsHub } from './modules/realtime/ws.hub';
import { initRealtimeBridge, shutdownRealtimeBridge } from './modules/realtime/realtime.bridge';

const server = http.createServer(app);
let isShuttingDown = false;

async function bootstrap(): Promise<void> {
    await runMigrations();
    await seedAdmin();
    await seedDemoMatch();

    initRealtimeBridge();
    wsHub.attach(server);

    server.listen(env.PORT, '0.0.0.0', () => {
        console.log(
            `Krikbuzz Live server running on 0.0.0.0:${env.PORT} (${env.NODE_ENV})`
        );
        startDemoSimulator();
    });
}

bootstrap().catch(async (err) => {
    console.error('Failed to start server:', err);
    stopDemoSimulator();
    shutdownRealtimeBridge();
    await Promise.allSettled([wsHub.close(), pool.end(), redis.quit()]);
    process.exit(1);
});

async function shutdown(signal: string): Promise<void> {
    if (isShuttingDown) return;
    isShuttingDown = true;

    console.log(`${signal} received. Shutting down gracefully...`);
    stopDemoSimulator();
    shutdownRealtimeBridge();

    await wsHub.close();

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