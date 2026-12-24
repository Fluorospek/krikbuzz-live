import http from 'http';
import { app } from './app';
import { env } from './config/env';
import { pool } from './db/pool';
import { redis } from './db/redis';

const server = http.createServer(app);

server.listen(env.PORT, () => {
    console.log(`Krikbuzz Live server running on port ${env.PORT} (${env.NODE_ENV})`);
});

async function shutdown(signal: string): Promise<void> {
    console.log(`${signal} received. Shutting down gracefully...`);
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