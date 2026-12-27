import crypto from 'crypto';
import { redis } from '../../db/redis';
import type { AskCitation } from './ask.analytics';

export const ASK_CACHE_TTL_SECONDS = 120;

export interface CachedAskEntry {
    answer: string;
    status: 'answered' | 'refused';
    citations: AskCitation[];
    followUps: string[];
    verified: boolean;
}

function normalizeQuestionForCache(question: string): string {
    return question
        .toLowerCase()
        .trim()
        .replace(/[^\p{L}\p{N}\s/]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function buildAskCacheKey(
    matchId: string,
    cycleNumber: number,
    lastSeq: number,
    question: string
): string {
    const normalized = normalizeQuestionForCache(question);
    const hash = crypto
        .createHash('sha256')
        .update(normalized)
        .digest('hex')
        .slice(0, 16);
    return `krikbuzz:ask:v1:${matchId}:${cycleNumber}:${lastSeq}:${hash}`;
}

export async function getCachedAskAnswer(
    key: string
): Promise<CachedAskEntry | null> {
    try {
        const raw = await redis.get(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<CachedAskEntry>;
        if (
            typeof parsed.answer !== 'string' ||
            (parsed.status !== 'answered' && parsed.status !== 'refused') ||
            !Array.isArray(parsed.citations) ||
            !Array.isArray(parsed.followUps) ||
            typeof parsed.verified !== 'boolean'
        ) {
            return null;
        }
        return parsed as CachedAskEntry;
    } catch (err) {
        console.warn('[AskMatch] Cache read failed, continuing without cache:', err);
        return null;
    }
}

export async function setCachedAskAnswer(
    key: string,
    entry: CachedAskEntry
): Promise<void> {
    try {
        await redis.set(key, JSON.stringify(entry), 'EX', ASK_CACHE_TTL_SECONDS);
    } catch (err) {
        console.warn('[AskMatch] Cache write failed, continuing:', err);
    }
}
