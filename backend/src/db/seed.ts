import bcrypt from 'bcryptjs';
import { pool } from './pool';
import { env } from '../config/env';
import { getDemoReplay } from '../modules/cricket/cricsheet.loader';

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

export async function seedDemoMatch(): Promise<void> {
    const replay = getDemoReplay();

    const result = await pool.query(
        `INSERT INTO matches (
            id, title, team_a, team_b, overs_limit, status,
            cycle_number, current_innings, batting_team, bowling_team
        )
        VALUES ('demo', $1, $2, $3, $4, 'live', 1, 1, $5, $6)
        ON CONFLICT (id) DO NOTHING
        RETURNING id, title`,
        [
            replay.title,
            replay.teamA,
            replay.teamB,
            replay.oversLimit,
            replay.battingFirst,
            replay.bowlingFirst,
        ]
    );

    if (result.rowCount && result.rowCount > 0) {
        console.log(
            `Seeded demo match: ${replay.title} (${replay.deliveries.length} Cricsheet deliveries loaded)`
        );
    }
}