import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../../db/pool';
import { env } from '../../config/env';
import { AppError } from '../../utils/errors';
import { AuthUser, UserRole } from '../../types/express';
import { LoginInput, SignupInput } from './auth.schema';

const BCRYPT_ROUNDS = 10;

interface UserRow {
    id: string;
    email: string;
    password_hash: string;
    name: string;
    role: UserRole;
    created_at: Date;
}

export interface AuthResponse {
    token: string;
    user: AuthUser;
}

function toPublicUser(row: Pick<UserRow, 'id' | 'email' | 'name' | 'role'>): AuthUser {
    return {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
    };
}

export function signToken(user: AuthUser): string {
    return jwt.sign(
        {
            sub: user.id,
            email: user.email,
            name: user.name,
            role: user.role,
        },
        env.JWT_SECRET,
        { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
    );
}

export async function signup(input: SignupInput): Promise<AuthResponse> {
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

    try {
        const result = await pool.query<UserRow>(
            `INSERT INTO users (email, password_hash, name, role)
            VALUES ($1, $2, $3, 'fan')
            RETURNING id, email, name, role`,
            [email, passwordHash, name]
        );

        const user = toPublicUser(result.rows[0]);
        return { token: signToken(user), user };
    } catch (err: unknown) {
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
            throw new AppError(409, 'An account with this email already exists');
        }
        throw err;
    }
}

export async function login(input: LoginInput): Promise<AuthResponse> {
    const email = input.email.trim().toLowerCase();

    const result = await pool.query<UserRow>(
        `SELECT id, email, password_hash, name, role
        FROM users
        WHERE LOWER(email) = $1
        LIMIT 1`,
        [email]
    );

    const row = result.rows[0];
    if (!row) {
        throw new AppError(401, 'Invalid email or password');
    }

    const passwordValid = await bcrypt.compare(input.password, row.password_hash);
    if (!passwordValid) {
        throw new AppError(401, 'Invalid email or password');
    }

    const user = toPublicUser(row);
    return { token: signToken(user), user };
}

export async function getUserById(userId: string): Promise<AuthUser> {
    const result = await pool.query<UserRow>(
        `SELECT id, email, name, role
        FROM users
        WHERE id = $1
        LIMIT 1`,
        [userId]
    );

    const row = result.rows[0];
    if (!row) {
        throw new AppError(401, 'User not found');
    }

    return toPublicUser(row);
}
