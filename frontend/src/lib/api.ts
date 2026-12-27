const TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';

export class ApiError extends Error {
    public readonly status: number;
    public readonly details?: Record<string, unknown>;

    constructor(status: number, message: string, details?: Record<string, unknown>) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.details = details;
    }
}

export function getStoredToken(): string | null {
    try {
        return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
        return null;
    }
}

export function setStoredToken(token: string | null): void {
    try {
        if (token) {
            localStorage.setItem(TOKEN_STORAGE_KEY, token);
        } else {
            localStorage.removeItem(TOKEN_STORAGE_KEY);
        }
    } catch {
        // Ignore storage errors in private browsing modes
    }
}

interface RequestOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    token?: string | null;
    signal?: AbortSignal;
    onResponse?: (res: Response) => void;
}

export async function apiRequest<T>(
    path: string,
    options: RequestOptions = {}
): Promise<T> {
    const token = options.token !== undefined ? options.token : getStoredToken();
    const headers: Record<string, string> = {
        Accept: 'application/json',
    };

    if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
    }
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(path, {
        method: options.method ?? 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: options.signal,
    });

    options.onResponse?.(res);

    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    if (text) {
        try {
            parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
            parsed = null;
        }
    }

    if (!res.ok) {
        const message =
            (parsed && typeof parsed.error === 'string' && parsed.error) ||
            `Request failed with status ${res.status}`;
        const details =
            parsed && typeof parsed.details === 'object' && parsed.details !== null
                ? (parsed.details as Record<string, unknown>)
                : undefined;
        throw new ApiError(res.status, message, details);
    }

    return parsed as T;
}