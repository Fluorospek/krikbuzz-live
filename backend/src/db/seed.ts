import bcrypt from 'bcryptjs';
import { pool } from './pool';
import { env } from '../config/env';

const BCRYPT_ROUNDS = 10;

export async function seedAdmin(): Promise<void> {
    const email = env.ADMIN_EMAIL.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, BCRYPT_ROUNDS);

    const result = await pool.query(
        `INSERT INTO users (email, password_hash, name, role)
        VALUES ($1, $2, $3, 'admin')
        ON CONFLICT (LOWER(email)) DO NOTHING
        RETURNING id, email`,
        [email, passwordHash, env.ADMIN_NAME]
    );

    if (result.rowCount && result.rowCount > 0) {
        console.log(`Seeded admin user: ${email}`);
    }
}