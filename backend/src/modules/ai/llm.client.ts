import { z } from 'zod';
import { env } from '../../config/env';

export type ActiveLlmProvider = 'groq' | 'gemini' | 'none';

export interface LlmGenerateOptions {
    systemPrompt: string;
    userPrompt: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    jsonMode?: boolean;
    /** Used for safety classifiers so Gemini returns a JSON verdict instead of blocking */
    allowUnsafeInput?: boolean;
}

export interface LlmTextResult {
    text: string;
    provider: Exclude<ActiveLlmProvider, 'none'>;
    model: string;
    latencyMs: number;
}

export interface LlmJsonResult<T> {
    data: T;
    provider: Exclude<ActiveLlmProvider, 'none'>;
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

export function resolveLlmProvider(): {
    provider: ActiveLlmProvider;
    model: string | null;
} {
    const hasGroq = Boolean(env.GROQ_API_KEY);
    const hasGemini = Boolean(env.GEMINI_API_KEY);

    if (env.LLM_PROVIDER === 'none') {
        return { provider: 'none', model: null };
    }
    if (env.LLM_PROVIDER === 'groq') {
        return hasGroq
            ? { provider: 'groq', model: env.GROQ_MODEL }
            : { provider: 'none', model: null };
    }
    if (env.LLM_PROVIDER === 'gemini') {
        return hasGemini
            ? { provider: 'gemini', model: env.GEMINI_MODEL }
            : { provider: 'none', model: null };
    }

    // auto: prefer Groq (lowest latency), then Gemini
    if (hasGroq) return { provider: 'groq', model: env.GROQ_MODEL };
    if (hasGemini) return { provider: 'gemini', model: env.GEMINI_MODEL };
    return { provider: 'none', model: null };
}

export function isLlmConfigured(): boolean {
    return resolveLlmProvider().provider !== 'none';
}

export function logLlmStatus(): void {
    const { provider, model } = resolveLlmProvider();
    if (provider === 'none') {
        console.warn(
            '[AI] No LLM API key configured (set GROQ_API_KEY or GEMINI_API_KEY). Running with rule-based fallbacks.'
        );
    } else {
        console.log(`[AI] LLM adapter ready: provider=${provider}, model=${model}`);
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
                reasoning_effort: "low"
            }),
        },
        options.timeoutMs ?? env.LLM_TIMEOUT_MS
    );

    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Groq API error (${res.status}): ${errText.slice(0, 300)}`);
    }

    const body = (await res.json()) as {
        choices?: Array<{
            message?: { content?: string | null };
            finish_reason?: string;
        }>;
    };

    const text = body.choices?.[0]?.message?.content?.trim();
    if (!text) {
        throw new Error('Groq returned an empty response');
    }

    return {
        text,
        provider: 'groq',
        model: env.GROQ_MODEL,
        latencyMs: Date.now() - t0,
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
        throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 300)}`);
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

    const text = candidate?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim();

    if (!text) {
        throw new Error('Gemini returned an empty response');
    }

    return {
        text,
        provider: 'gemini',
        model: env.GEMINI_MODEL,
        latencyMs: Date.now() - t0,
    };
}

export async function generateText(
    options: LlmGenerateOptions
): Promise<LlmTextResult> {
    const { provider } = resolveLlmProvider();
    if (provider === 'none') {
        throw new LlmUnavailableError('No LLM provider configured');
    }

    if (provider === 'groq') {
        return callGroq(options);
    }
    return callGemini(options);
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
    const result = await generateText({ ...options, jsonMode: true });
    const cleaned = extractJsonObject(result.text);

    let parsedRaw: unknown;
    try {
        parsedRaw = JSON.parse(cleaned);
    } catch (err) {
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
}