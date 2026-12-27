import { z } from 'zod';
import { env } from '../../config/env';

export type ActiveLlmProvider = 'groq' | 'gemini' | 'none';
type ConcreteLlmProvider = Exclude<ActiveLlmProvider, 'none'>;

export interface LlmGenerateOptions {
    systemPrompt: string;
    userPrompt: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    jsonMode?: boolean;
    /** Used for safety classifiers so Gemini returns a JSON verdict instead of blocking */
    allowUnsafeInput?: boolean;
    /** Background tasks (e.g. live ball commentary) back off harder so critical requests (e.g. moderation) keep LLM quota */
    priority?: 'critical' | 'background';
}

export interface LlmTextResult {
    text: string;
    provider: ConcreteLlmProvider;
    model: string;
    latencyMs: number;
    finishReason?: string;
}

export interface LlmJsonResult<T> {
    data: T;
    provider: ConcreteLlmProvider;
    model: string;
    latencyMs: number;
}

export class LlmSafetyBlockError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'LlmSafetyBlockError';
    }
}

export class LlmUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'LlmUnavailableError';
    }
}

class LlmHttpError extends Error {
    constructor(
        public readonly provider: ConcreteLlmProvider,
        public readonly status: number,
        message: string,
        public readonly retryAfterMs: number | null = null,
        public readonly isDailyQuota: boolean = false
    ) {
        super(message);
        this.name = 'LlmHttpError';
    }
}

const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 30_000;
const MIN_RATE_LIMIT_COOLDOWN_MS = 10_000;
const MAX_RATE_LIMIT_COOLDOWN_MS = 30 * 60_000;
const DAILY_QUOTA_THRESHOLD_MS = 2 * 60_000;
const CONFIG_ERROR_COOLDOWN_MS = 10 * 60_000;
const BACKGROUND_TRANSIENT_COOLDOWN_MS = 15_000;

interface ProviderCooldownState {
    /** Blocks both critical and background calls (daily quota exhaustion or 401/403/404) */
    hardUntil: number;
    /** Blocks background calls and deprioritizes for critical calls (short RPM 429 or transient errors) */
    softUntil: number;
}

const providerCooldown: Record<ConcreteLlmProvider, ProviderCooldownState> = {
    groq: { hardUntil: 0, softUntil: 0 },
    gemini: { hardUntil: 0, softUntil: 0 },
};

function parseDurationMs(raw: string | null | undefined): number | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // Plain numeric Retry-After header (seconds)
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const seconds = Number(trimmed);
        return Number.isFinite(seconds) && seconds > 0
            ? Math.round(seconds * 1000)
            : null;
    }

    // Compound durations like "14m24s", "1h2m3s", "24h0m0s", "500ms", "1m0.5s"
    const tokenRegex = /(\d+(?:\.\d+)?)(ms|h|m|s)/gi;
    let totalMs = 0;
    let matchedAny = false;
    for (const match of trimmed.matchAll(tokenRegex)) {
        matchedAny = true;
        const value = Number(match[1]);
        const unit = match[2].toLowerCase();
        if (!Number.isFinite(value)) continue;
        if (unit === 'h') totalMs += value * 3_600_000;
        else if (unit === 'm') totalMs += value * 60_000;
        else if (unit === 's') totalMs += value * 1000;
        else if (unit === 'ms') totalMs += value;
    }

    return matchedAny && totalMs > 0 ? Math.round(totalMs) : null;
}

function extractRetryAfterMs(headers: Headers, errBody: string): number | null {
    // Groq ("Please try again in 14m24s.") and Gemini ("retryDelay": "37s")
    const bodyMatch =
        errBody.match(/try again in\s+([0-9hms.]+)/i) ??
        errBody.match(/"retryDelay"\s*:\s*"([0-9hms.]+)"/i);
    const fromBody = parseDurationMs(bodyMatch?.[1]);
    if (fromBody !== null) return fromBody;

    const fromRetryHeader = parseDurationMs(headers.get('retry-after'));
    if (fromRetryHeader !== null) return fromRetryHeader;

    return parseDurationMs(headers.get('x-ratelimit-reset-requests'));
}

function isDailyQuotaBody(errBody: string): boolean {
    return /per\s*day|requestsperday|\brpd\b|daily/i.test(errBody);
}

function isHardCooledDown(provider: ConcreteLlmProvider, now: number): boolean {
    return providerCooldown[provider].hardUntil > now;
}

function isAnyCooledDown(provider: ConcreteLlmProvider, now: number): boolean {
    const state = providerCooldown[provider];
    return state.hardUntil > now || state.softUntil > now;
}

function recordProviderFailure(provider: ConcreteLlmProvider, err: unknown): void {
    const state = providerCooldown[provider];
    const now = Date.now();
    let scope: 'hard' | 'soft' = 'soft';
    let cooldownMs = BACKGROUND_TRANSIENT_COOLDOWN_MS;

    if (err instanceof LlmHttpError) {
        if (err.status === 429) {
            const parsed = err.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS;
            cooldownMs = Math.min(
                MAX_RATE_LIMIT_COOLDOWN_MS,
                Math.max(MIN_RATE_LIMIT_COOLDOWN_MS, parsed)
            );
            // Only hard-block critical requests when daily quota is exhausted or reset is long
            scope =
                err.isDailyQuota || cooldownMs >= DAILY_QUOTA_THRESHOLD_MS
                    ? 'hard'
                    : 'soft';
        } else if (err.status === 401 || err.status === 403 || err.status === 404) {
            cooldownMs = CONFIG_ERROR_COOLDOWN_MS;
            scope = 'hard';
        }
    }

    if (scope === 'hard') {
        state.hardUntil = Math.max(state.hardUntil, now + cooldownMs);
    }
    state.softUntil = Math.max(state.softUntil, now + cooldownMs);

    const reason = err instanceof Error ? err.message : String(err);
    console.warn(
        `[AI] Provider ${provider} ${scope}-cooled down for ${Math.ceil(cooldownMs / 1000)}s: ${reason}`
    );
}

function getConfiguredProviders(): Array<{
    provider: ConcreteLlmProvider;
    model: string;
}> {
    const providers: Array<{ provider: ConcreteLlmProvider; model: string }> = [];
    const hasGroq = Boolean(env.GROQ_API_KEY);
    const hasGemini = Boolean(env.GEMINI_API_KEY);

    if (env.LLM_PROVIDER === 'none') {
        return providers;
    }
    if (env.LLM_PROVIDER === 'groq') {
        if (hasGroq) providers.push({ provider: 'groq', model: env.GROQ_MODEL });
        return providers;
    }
    if (env.LLM_PROVIDER === 'gemini') {
        if (hasGemini) providers.push({ provider: 'gemini', model: env.GEMINI_MODEL });
        return providers;
    }

    // auto: prefer Groq (lowest latency), then fail over to Gemini
    if (hasGroq) providers.push({ provider: 'groq', model: env.GROQ_MODEL });
    if (hasGemini) providers.push({ provider: 'gemini', model: env.GEMINI_MODEL });
    return providers;
}

export function resolveLlmProvider(): {
    provider: ActiveLlmProvider;
    model: string | null;
} {
    const configured = getConfiguredProviders();
    if (configured.length === 0) {
        return { provider: 'none', model: null };
    }
    const now = Date.now();
    const fullyReady = configured.find((p) => !isAnyCooledDown(p.provider, now));
    if (fullyReady) return fullyReady;
    const nonHard = configured.find((p) => !isHardCooledDown(p.provider, now));
    return nonHard ?? configured[0];
}

export function isLlmConfigured(): boolean {
    return getConfiguredProviders().length > 0;
}

export function logLlmStatus(): void {
    const configured = getConfiguredProviders();
    if (configured.length === 0) {
        console.warn(
            '[AI] No LLM API key configured (set GROQ_API_KEY or GEMINI_API_KEY). Running with rule-based fallbacks.'
        );
    } else {
        const [primary, fallback] = configured;
        const fallbackNote = fallback
            ? ` (fallback=${fallback.provider}:${fallback.model})`
            : '';
        console.log(
            `[AI] LLM adapter ready: provider=${primary.provider}, model=${primary.model}${fallbackNote}`
        );
    }
}

async function fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number
): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function callGroq(options: LlmGenerateOptions): Promise<LlmTextResult> {
    const apiKey = env.GROQ_API_KEY;
    if (!apiKey) {
        throw new LlmUnavailableError('GROQ_API_KEY is not configured');
    }

    // Groq requires the word "JSON" in the prompt when response_format is json_object
    const systemPrompt =
        options.jsonMode && !/json/i.test(options.systemPrompt)
            ? `${options.systemPrompt}\nRespond strictly with a valid JSON object.`
            : options.systemPrompt;

    const isGptOssReasoningModel = /^openai\/gpt-oss/i.test(env.GROQ_MODEL);

    const t0 = Date.now();
    const res = await fetchWithTimeout(
        'https://api.groq.com/openai/v1/chat/completions',
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: env.GROQ_MODEL,
                temperature: options.temperature ?? 0.2,
                max_tokens: options.maxTokens ?? 256,
                ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: options.userPrompt },
                ],
                ...(isGptOssReasoningModel ? { reasoning_effort: 'low' } : {}),
            }),
        },
        options.timeoutMs ?? env.LLM_TIMEOUT_MS
    );

    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new LlmHttpError(
            'groq',
            res.status,
            `Groq API error (${res.status}): ${errText.slice(0, 300)}`,
            extractRetryAfterMs(res.headers, errText),
            isDailyQuotaBody(errText)
        );
    }

    const body = (await res.json()) as {
        choices?: Array<{
            message?: { content?: string | null };
            finish_reason?: string;
        }>;
    };

    const choice = body.choices?.[0];
    const finishReason = choice?.finish_reason;
    const text = choice?.message?.content?.trim();
    if (!text) {
        throw new Error(
            `Groq returned an empty response (finish_reason=${finishReason ?? 'unknown'})`
        );
    }

    return {
        text,
        provider: 'groq',
        model: env.GROQ_MODEL,
        latencyMs: Date.now() - t0,
        finishReason,
    };
}

async function callGemini(options: LlmGenerateOptions): Promise<LlmTextResult> {
    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new LlmUnavailableError('GEMINI_API_KEY is not configured');
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        env.GEMINI_MODEL
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const safetySettings = options.allowUnsafeInput
        ? [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
        ]
        : undefined;

    const t0 = Date.now();
    const res = await fetchWithTimeout(
        endpoint,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                systemInstruction: {
                    parts: [{ text: options.systemPrompt }],
                },
                contents: [
                    {
                        role: 'user',
                        parts: [{ text: options.userPrompt }],
                    },
                ],
                generationConfig: {
                    temperature: options.temperature ?? 0.2,
                    maxOutputTokens: options.maxTokens ?? 256,
                    ...(options.jsonMode ? { responseMimeType: 'application/json' } : {}),
                },
                ...(safetySettings ? { safetySettings } : {}),
            }),
        },
        options.timeoutMs ?? env.LLM_TIMEOUT_MS
    );

    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new LlmHttpError(
            'gemini',
            res.status,
            `Gemini API error (${res.status}): ${errText.slice(0, 300)}`,
            extractRetryAfterMs(res.headers, errText),
            isDailyQuotaBody(errText)
        );
    }

    const body = (await res.json()) as {
        promptFeedback?: { blockReason?: string };
        candidates?: Array<{
            finishReason?: string;
            content?: { parts?: Array<{ text?: string }> };
        }>;
    };

    if (body.promptFeedback?.blockReason) {
        throw new LlmSafetyBlockError(
            `Gemini blocked prompt: ${body.promptFeedback.blockReason}`
        );
    }

    const candidate = body.candidates?.[0];
    if (
        candidate?.finishReason === 'SAFETY' ||
        candidate?.finishReason === 'PROHIBITED_CONTENT'
    ) {
        throw new LlmSafetyBlockError(
            `Gemini blocked response: ${candidate.finishReason}`
        );
    }

    const finishReason = candidate?.finishReason;
    const text = candidate?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim();

    if (!text) {
        throw new Error(
            `Gemini returned an empty response (finishReason=${finishReason ?? 'unknown'})`
        );
    }

    return {
        text,
        provider: 'gemini',
        model: env.GEMINI_MODEL,
        latencyMs: Date.now() - t0,
        finishReason,
    };
}

async function callProvider(
    provider: ConcreteLlmProvider,
    options: LlmGenerateOptions
): Promise<LlmTextResult> {
    try {
        return provider === 'groq'
            ? await callGroq(options)
            : await callGemini(options);
    } catch (err) {
        if (err instanceof LlmSafetyBlockError) {
            throw err;
        }
        recordProviderFailure(provider, err);
        throw err;
    }
}

async function runWithProviderFailover<T>(
    options: LlmGenerateOptions,
    transform: (result: LlmTextResult) => T
): Promise<T> {
    const configured = getConfiguredProviders();
    if (configured.length === 0) {
        throw new LlmUnavailableError('No LLM provider configured');
    }

    const now = Date.now();
    const priority = options.priority ?? 'critical';
    const fullyReady = configured.filter((entry) => !isAnyCooledDown(entry.provider, now));

    let candidates = fullyReady;
    if (candidates.length === 0) {
        if (priority === 'critical') {
            // For critical calls (moderation, ask, summary), still try providers that are only soft-cooled (short RPM 429 or transient error)
            candidates = configured.filter((entry) => !isHardCooledDown(entry.provider, now));
        }

        if (candidates.length === 0) {
            const earliestMs = Math.min(
                ...configured.map((entry) =>
                    priority === 'critical'
                        ? providerCooldown[entry.provider].hardUntil
                        : Math.max(
                            providerCooldown[entry.provider].hardUntil,
                            providerCooldown[entry.provider].softUntil
                        )
                )
            );
            const waitSec = Math.max(1, Math.ceil((earliestMs - now) / 1000));
            throw new LlmUnavailableError(
                `All configured LLM providers are in cooldown (next retry in ${waitSec}s)`
            );
        }
    }

    let lastError: unknown;
    for (let i = 0; i < candidates.length; i++) {
        const { provider } = candidates[i];
        try {
            const raw = await callProvider(provider, options);
            return transform(raw);
        } catch (err) {
            if (err instanceof LlmSafetyBlockError) {
                throw err;
            }
            lastError = err;
            if (i < candidates.length - 1) {
                const next = candidates[i + 1].provider;
                console.warn(
                    `[AI] Failing over LLM request from ${provider} to ${next}`
                );
            }
        }
    }

    throw lastError instanceof Error
        ? lastError
        : new Error(String(lastError ?? 'All LLM providers failed'));
}

export async function generateText(
    options: LlmGenerateOptions
): Promise<LlmTextResult> {
    return runWithProviderFailover(options, (result) => result);
}

function extractJsonObject(raw: string): string {
    const trimmed = raw.trim();
    const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenced?.[1]) {
        return fenced[1].trim();
    }

    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
        return trimmed.slice(start, end + 1);
    }
    return trimmed;
}

export async function generateJson<T extends z.ZodTypeAny>(
    options: Omit<LlmGenerateOptions, 'jsonMode'>,
    schema: T
): Promise<LlmJsonResult<z.infer<T>>> {
    return runWithProviderFailover({ ...options, jsonMode: true }, (result) => {
        const cleaned = extractJsonObject(result.text);

        let parsedRaw: unknown;
        try {
            parsedRaw = JSON.parse(cleaned);
        } catch {
            throw new Error(
                `LLM returned invalid JSON (${result.provider}): ${cleaned.slice(0, 200)}`
            );
        }

        const validated = schema.parse(parsedRaw);
        return {
            data: validated,
            provider: result.provider,
            model: result.model,
            latencyMs: result.latencyMs,
        };
    });
}