import 'dotenv/config';
import { z } from 'zod';
import crypto from 'crypto'

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    DATABASE_SSL: z.enum(['true', 'false']).default('false'),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_EXPIRES_IN: z.string().default('7d'),
    ADMIN_EMAIL: z.string().trim().email().default('admin@krikbuzz.com'),
    ADMIN_PASSWORD: z.string().min(8, 'ADMIN_PASSWORD must be at least 8 characters'),
    ADMIN_NAME: z.string().trim().min(1).default('Krikbuzz Admin'),
    CORS_ORIGIN: z.string().default('*'),
    SIMULATOR_ENABLED: z.enum(['true', 'false']).default('true'),
    SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(500).max(10_000).default(2800),
    SIMULATOR_RESET_PAUSE_MS: z.coerce.number().int().min(1000).max(60_000).default(6000),
    INSTANCE_ID: z.string().trim().optional(),
    LLM_PROVIDER: z.enum(['auto', 'groq', 'gemini', 'none']).default('auto'),
    GROQ_API_KEY: z.string().trim().optional(),
    GROQ_MODEL: z.string().trim().min(1).default('llama-3.1-8b-instant'),
    GEMINI_API_KEY: z.string().trim().optional(),
    GEMINI_MODEL: z.string().trim().min(1).default('gemini-2.5-flash-lite'),
    LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(20_000).default(4500),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
    console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
    process.exit(1);
}
export const env = {
    ...parsed.data,
    INSTANCE_ID: parsed.data.INSTANCE_ID || `inst-${crypto.randomUUID().slice(0, 8)}`,
};