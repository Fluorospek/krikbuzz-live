import { Pool } from 'pg';
import { env } from '../config/env';

export const pool = new Pool({
    connectionString: env.DATABASE_URL,
    ssl: env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL idle client error:', err);
});

export async function checkPostgres(): Promise<void> {
    await pool.query('SELECT 1');
}