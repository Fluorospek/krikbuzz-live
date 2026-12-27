export const STANDARD_REFUSAL_MESSAGE =
    'I cannot answer that because the requested information is not available in the stored match data.';

const STRUCTURAL_NUMBER_ALLOWLIST = new Set([
    '0',
    '1',
    '2',
    '3',
    '4',
    '6',
    '10',
    '20',
]);

const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
    /\b(weather|temperature|celsius|fahrenheit|humidity|forecast|uv\s+index|wind\s+speed|air\s+quality|raining|rain\s+delay)\b/i,
    /\b(how\s+old|player'?s?\s+age|\bage\s+of\b|birthday|born\s+in|height\s+of|weight\s+of|wife|girlfriend|husband|married|family|hometown)\b/i,
    /\b(salary|net\s+worth|contract\s+value|auction\s+price|endorsement|jersey\s+number|shoe\s+size|ticket\s+price|tickets?\s+cost)\b/i,
    /\b(stadium\s+capacity|seating\s+capacity|pitch\s+report|who\s+is\s+the\s+umpire|umpires?|match\s+referee|tv\s+commentator|head\s+coach|team\s+owner|toss\s+winner|who\s+won\s+the\s+toss)\b/i,
    /\b(career|lifetime|all[- ]time)\b.*\b(runs?|wickets?|centuries|hundreds|fifties|sixes|fours|matches|average|strike\s+rate|stats?|records?|trophies|titles)\b/i,
    /\b(odi|test|t20i|world\s+cup)\s+(centuries|hundreds|fifties|wickets|runs|matches|average|titles|trophies|records?)\b/i,
    /\b(who\s+will\s+win|predict\s+the\s+winner|betting\s+odds|fantasy\s+points|dream11|win\s+probability)\b/i,
    /\b(president|prime\s+minister|stock\s+price|bitcoin|crypto|recipe|capital\s+of|population\s+of)\b/i,
];

const REFUSAL_PHRASES = [
    'not available',
    'cannot answer',
    "can't answer",
    'do not have',
    "don't have",
    'no information',
    'not present',
    'not in the',
    'not included',
    'not stored',
    'unable to answer',
    'only answer',
];

export function sanitizePromptText(raw: string): string {
    return raw
        // Remove ASCII control characters (except standard space/tab)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
        // Neutralize triple-quote delimiter breakouts
        .replace(/"""+/g, '"')
        .replace(/\r?\n+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function looksLikeRefusal(answer: string): boolean {
    const lower = answer.toLowerCase();
    return REFUSAL_PHRASES.some((phrase) => lower.includes(phrase));
}

export function detectObviousOutOfScope(question: string): boolean {
    const normalized = sanitizePromptText(question).toLowerCase();
    return OUT_OF_SCOPE_PATTERNS.some((pattern) => pattern.test(normalized));
}

function normalizeNumberToken(token: string): string | null {
    const parsed = Number(token);
    if (!Number.isFinite(parsed)) return null;
    return parsed.toString();
}

function extractNumbers(text: string): string[] {
    const matches = text.match(/\d+(?:\.\d+)?/g);
    if (!matches) return [];
    const normalized: string[] = [];
    for (const token of matches) {
        const clean = normalizeNumberToken(token);
        if (clean !== null) normalized.push(clean);
    }
    return normalized;
}

export interface GroundingVerificationResult {
    verified: boolean;
    ungroundedNumbers: string[];
}

export function verifyAnswerGrounding(
    answer: string,
    status: 'answered' | 'refused',
    contextJson: string,
    question: string
): GroundingVerificationResult {
    if (status === 'refused' || looksLikeRefusal(answer)) {
        return { verified: true, ungroundedNumbers: [] };
    }

    const allowed = new Set<string>(STRUCTURAL_NUMBER_ALLOWLIST);
    for (const num of extractNumbers(contextJson)) {
        allowed.add(num);
    }
    for (const num of extractNumbers(question)) {
        allowed.add(num);
    }

    const answerNumbers = extractNumbers(answer);
    const ungrounded = new Set<string>();
    for (const num of answerNumbers) {
        if (!allowed.has(num)) {
            ungrounded.add(num);
        }
    }

    return {
        verified: ungrounded.size === 0,
        ungroundedNumbers: Array.from(ungrounded),
    };
}
