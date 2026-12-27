import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertCircle,
    Check,
    Clock,
    Copy,
    Database,
    HelpCircle,
    Loader2,
    LogIn,
    RefreshCw,
    Send,
    ShieldCheck,
    Sparkles,
    Trash2,
    Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';
import type {
    AskCitation,
    AskHistoryTurn,
    AskMatchAsOf,
    AskMatchResponse,
    MatchScoreboard,
} from '../types/api';

interface AskMatchPanelProps {
    matchId: string;
    scoreboard: MatchScoreboard;
}

interface QaItem {
    id: string;
    question: string;
    answer: string;
    status: 'answered' | 'refused';
    source: 'llm' | 'cache' | 'fallback';
    asOf: AskMatchAsOf;
    citations: AskCitation[];
    followUps: string[];
    verified: boolean;
    timestamp: string;
}

const MAX_STORED_ITEMS = 20;
const MAX_HISTORY_TURNS = 4;

function storageKey(matchId: string, userId: string): string {
    return `krikbuzz_ask_history_${matchId}_${userId}`;
}

function makeItemId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadStoredHistory(matchId: string, userId: string): QaItem[] {
    try {
        const raw = sessionStorage.getItem(storageKey(matchId, userId));
        if (!raw) return [];
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
            (item): item is QaItem =>
                typeof item === 'object' &&
                item !== null &&
                typeof (item as QaItem).id === 'string' &&
                typeof (item as QaItem).question === 'string' &&
                typeof (item as QaItem).answer === 'string' &&
                typeof (item as QaItem).asOf?.cycleNumber === 'number' &&
                typeof (item as QaItem).asOf?.seq === 'number'
        );
    } catch {
        return [];
    }
}

function saveStoredHistory(matchId: string, userId: string, items: QaItem[]): void {
    try {
        sessionStorage.setItem(
            storageKey(matchId, userId),
            JSON.stringify(items.slice(-MAX_STORED_ITEMS))
        );
    } catch {
        // Ignore storage quota or private-mode errors
    }
}

function clearStoredHistory(matchId: string, userId: string): void {
    try {
        sessionStorage.removeItem(storageKey(matchId, userId));
    } catch {
        // Ignore storage errors
    }
}

function buildLiveSuggestedQuestions(scoreboard: MatchScoreboard): string[] {
    const active = scoreboard.activeInnings;
    const hasBalls =
        scoreboard.innings1.legalBalls > 0 ||
        scoreboard.innings1.extras.total > 0 ||
        (scoreboard.innings2?.legalBalls ?? 0) > 0;

    if (!hasBalls) {
        return [
            'What is the current score and run rate?',
            'Who is batting first?',
            'How many overs are in this match?',
            'Who are the two teams playing?',
        ];
    }

    const chips: string[] = ['Who is the top scorer so far?'];

    if (
        scoreboard.match.status === 'live' &&
        scoreboard.match.currentInnings === 2 &&
        scoreboard.requiredRuns !== null
    ) {
        chips.push('What is the chase equation right now?');
    } else if (scoreboard.match.status === 'completed' && scoreboard.match.resultText) {
        chips.push('Who won the match and what was the score?');
    }

    if (active.striker && scoreboard.match.status === 'live') {
        chips.push(`How is ${active.striker} batting so far?`);
    }

    chips.push('Which bowler has the best economy?');
    chips.push('What is the highest scoring over?');

    if (active.bowler && scoreboard.match.status === 'live' && chips.length < 5) {
        chips.push(`What are ${active.bowler}'s bowling figures?`);
    } else if (chips.length < 5) {
        chips.push('How many boundaries have been hit?');
    }

    return Array.from(new Set(chips)).slice(0, 5);
}

function SourceBadge({ item }: { item: QaItem }) {
    if (item.status === 'refused') {
        return (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                <HelpCircle className="h-2.5 w-2.5" aria-hidden="true" />
                Not in match data
            </span>
        );
    }

    if (item.source === 'cache') {
        return (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                <Zap className="h-2.5 w-2.5" aria-hidden="true" />
                Cached
            </span>
        );
    }

    if (item.source === 'fallback') {
        return (
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-600/60 bg-slate-800/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                <Database className="h-2.5 w-2.5" aria-hidden="true" />
                SQL Fallback
            </span>
        );
    }

    return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
            <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
            {item.verified ? 'Verified' : 'Match AI'}
        </span>
    );
}

export function AskMatchPanel({ matchId, scoreboard }: AskMatchPanelProps) {
    const { user } = useAuth();
    // Keying resets all transient state and aborts in-flight requests cleanly on account/match switch
    return (
        <AskMatchPanelInner
            key={`${matchId}:${user?.id ?? 'guest'}`}
            matchId={matchId}
            scoreboard={scoreboard}
        />
    );
}

function AskMatchPanelInner({ matchId, scoreboard }: AskMatchPanelProps) {
    const { user, isAuthenticated, openAuthModal } = useAuth();
    const userId = user?.id ?? null;

    const [question, setQuestion] = useState('');
    const [history, setHistory] = useState<QaItem[]>(() =>
        userId ? loadStoredHistory(matchId, userId) : []
    );
    const [asking, setAsking] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);
    const [cooldownSec, setCooldownSec] = useState(0);
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [liveAnnouncement, setLiveAnnouncement] = useState('');

    const threadRef = useRef<HTMLDivElement | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const copyTimerRef = useRef<number | null>(null);

    const suggestedQuestions = useMemo(
        () => buildLiveSuggestedQuestions(scoreboard),
        [scoreboard]
    );

    const currentCycle = scoreboard.match.cycleNumber;
    const currentSeq = scoreboard.match.lastSeq;

    // Persist history updates in sessionStorage for signed-in user
    useEffect(() => {
        if (!userId) return;
        saveStoredHistory(matchId, userId, history);
    }, [matchId, userId, history]);

    // Cooldown countdown timer for HTTP 429
    useEffect(() => {
        if (cooldownSec <= 0) return;
        const timer = window.setInterval(() => {
            setCooldownSec((s) => (s <= 1 ? 0 : s - 1));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [cooldownSec]);

    // Scroll thread to bottom when new entries or loading state appear
    useEffect(() => {
        if (threadRef.current) {
            threadRef.current.scrollTop = threadRef.current.scrollHeight;
        }
    }, [history.length, asking]);

    // Cancel in-flight request and copy timer on unmount
    useEffect(() => {
        return () => {
            abortRef.current?.abort();
            if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current);
            }
        };
    }, []);

    function handleClear() {
        abortRef.current?.abort();
        setAsking(false);
        setHistory([]);
        setError(null);
        setLastFailedQuestion(null);
        setLiveAnnouncement('Conversation cleared.');
        if (user) {
            clearStoredHistory(matchId, user.id);
        }
    }

    async function handleCopy(item: QaItem) {
        try {
            await navigator.clipboard.writeText(item.answer);
            setCopiedId(item.id);
            if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current);
            }
            copyTimerRef.current = window.setTimeout(() => {
                setCopiedId(null);
            }, 1600);
        } catch {
            // Ignore clipboard errors in restricted browsers
        }
    }

    async function submitQuestion(rawQuestion: string) {
        const trimmed = rawQuestion.trim();
        if (trimmed.length < 2 || asking || cooldownSec > 0) return;

        if (!isAuthenticated) {
            openAuthModal('login');
            return;
        }

        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        setAsking(true);
        setError(null);
        setLastFailedQuestion(null);
        setQuestion('');
        setLiveAnnouncement('Querying live match stats.');

        // Send up to last 4 turns from the current cycle for pronoun resolution
        const sameCycleHistory: AskHistoryTurn[] = history
            .filter((item) => item.asOf.cycleNumber === currentCycle)
            .slice(-MAX_HISTORY_TURNS)
            .map((item) => ({
                question: item.question,
                answer: item.answer,
            }));

        try {
            const res = await apiRequest<AskMatchResponse>(
                `/api/matches/${encodeURIComponent(matchId)}/ask`,
                {
                    method: 'POST',
                    body: {
                        question: trimmed,
                        ...(sameCycleHistory.length > 0
                            ? { history: sameCycleHistory }
                            : {}),
                    },
                    signal: controller.signal,
                }
            );

            if (controller.signal.aborted) return;

            const newItem: QaItem = {
                id: makeItemId(),
                question: trimmed,
                answer: res.answer,
                status: res.status ?? 'answered',
                source: res.source ?? 'llm',
                asOf: res.asOf ?? {
                    cycleNumber: currentCycle,
                    seq: currentSeq,
                    innings: scoreboard.match.currentInnings,
                    score: `${scoreboard.activeInnings.runs}/${scoreboard.activeInnings.wickets}`,
                    overs: scoreboard.activeInnings.overs,
                    status: scoreboard.match.status,
                },
                citations: Array.isArray(res.citations) ? res.citations : [],
                followUps: Array.isArray(res.followUps) ? res.followUps : [],
                verified: res.verified ?? true,
                timestamp: new Date().toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                }),
            };

            setHistory((prev) => [...prev, newItem].slice(-MAX_STORED_ITEMS));
            setLiveAnnouncement(
                newItem.status === 'refused'
                    ? `Not in match data: ${newItem.answer}`
                    : `Answer received: ${newItem.answer}`
            );
        } catch (err) {
            if (controller.signal.aborted) return;
            setQuestion(trimmed);
            setLastFailedQuestion(trimmed);

            if (err instanceof ApiError) {
                if (err.status === 401) {
                    setError('Your session expired. Please sign in to ask questions.');
                    openAuthModal('login');
                } else if (err.status === 429) {
                    const retrySec =
                        typeof err.details?.retryAfterSeconds === 'number'
                            ? err.details.retryAfterSeconds
                            : 5;
                    setCooldownSec(Math.max(1, retrySec));
                    setError(err.message);
                } else {
                    setError(err.message);
                }
            } else {
                setError('Unable to reach Ask the Match right now. Please retry.');
            }
        } finally {
            if (abortRef.current === controller) {
                abortRef.current = null;
                setAsking(false);
            }
        }
    }

    function handleSubmit(e: FormEvent) {
        e.preventDefault();
        void submitQuestion(question);
    }

    const lastItem = history.length > 0 ? history[history.length - 1] : null;
    const cycleAdvancedSinceLast =
        lastItem !== null && lastItem.asOf.cycleNumber < currentCycle;

    return (
        <section
            aria-label="Ask the match AI assistant"
            className="flex h-[540px] flex-col rounded-2xl border border-slate-800 bg-slate-900/70 shadow-lg"
        >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
                <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-white">Ask the Match</h3>
                </div>
                <div className="flex items-center gap-2">
                    <span className="hidden text-[11px] text-slate-400 sm:inline">
                        SQL-Grounded • 20 / min
                    </span>
                    {history.length > 0 && isAuthenticated && (
                        <button
                            type="button"
                            onClick={handleClear}
                            aria-label="Clear match Q&A history"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2 py-1 text-[10px] font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white"
                        >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            Clear
                        </button>
                    )}
                </div>
            </div>

            {/* Live in-scope prompt chips */}
            <div className="border-b border-slate-800/80 px-4 py-2.5">
                <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label="Quick match questions"
                >
                    {suggestedQuestions.map((prompt) => (
                        <button
                            key={prompt}
                            type="button"
                            disabled={asking || cooldownSec > 0}
                            onClick={() => void submitQuestion(prompt)}
                            className="rounded-full border border-slate-700/80 bg-slate-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50"
                        >
                            {prompt}
                        </button>
                    ))}
                </div>
            </div>

            {/* Polite screen-reader announcer for latest status/reply only */}
            <div className="sr-only" aria-live="polite" aria-atomic="true">
                {liveAnnouncement}
            </div>

            {/* Q&A thread */}
            <div
                ref={threadRef}
                className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3"
            >
                {history.length === 0 && !asking ? (
                    <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                        <HelpCircle className="h-7 w-7 text-slate-700" aria-hidden="true" />
                        <p className="mt-2 text-xs font-semibold text-slate-300">
                            {isAuthenticated
                                ? 'Ask anything backed by live ball-by-ball data'
                                : 'Sign in to ask live match questions'}
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500">
                            Every answer is verified strictly against stored match statistics —
                            including partnerships, matchups, phase splits, and over breakdowns.
                        </p>
                    </div>
                ) : (
                    <>
                        {history.map((item, idx) => {
                            const prev = idx > 0 ? history[idx - 1] : null;
                            const showCycleDivider =
                                prev !== null &&
                                prev.asOf.cycleNumber !== item.asOf.cycleNumber;
                            const isLatest = idx === history.length - 1;
                            const scoreAdvanced =
                                isLatest &&
                                item.status === 'answered' &&
                                item.asOf.cycleNumber === currentCycle &&
                                currentSeq > item.asOf.seq;

                            return (
                                <div key={item.id} className="space-y-2.5">
                                    {showCycleDivider && (
                                        <div className="flex items-center gap-2 py-1 text-[10px] font-medium text-amber-300/90">
                                            <span className="h-px flex-1 bg-amber-500/25" />
                                            <span>
                                                Match cycle {item.asOf.cycleNumber} started
                                            </span>
                                            <span className="h-px flex-1 bg-amber-500/25" />
                                        </div>
                                    )}

                                    <div className="space-y-1.5">
                                        {/* User question bubble */}
                                        <div className="flex justify-end">
                                            <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-emerald-500/20 px-3.5 py-2 text-xs font-medium text-emerald-50 ring-1 ring-emerald-500/30">
                                                {item.question}
                                            </div>
                                        </div>

                                        {/* Answer card */}
                                        <div className="flex justify-start">
                                            <div
                                                className={`w-full max-w-[95%] rounded-2xl rounded-bl-sm border px-3.5 py-2.5 text-sm leading-relaxed ${item.status === 'refused'
                                                    ? 'border-amber-500/30 bg-amber-950/20 text-amber-100'
                                                    : 'border-slate-800 bg-slate-950/90 text-slate-200'
                                                    }`}
                                            >
                                                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <SourceBadge item={item} />
                                                        <span className="text-[10px] text-slate-500">
                                                            As of {item.asOf.overs} ov ({item.asOf.score})
                                                            {item.asOf.cycleNumber !== currentCycle
                                                                ? ` • Cycle ${item.asOf.cycleNumber}`
                                                                : ''}
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="text-[10px] text-slate-500">
                                                            {item.timestamp}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => void handleCopy(item)}
                                                            aria-label="Copy answer"
                                                            className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
                                                        >
                                                            {copiedId === item.id ? (
                                                                <Check
                                                                    className="h-3 w-3 text-emerald-400"
                                                                    aria-hidden="true"
                                                                />
                                                            ) : (
                                                                <Copy
                                                                    className="h-3 w-3"
                                                                    aria-hidden="true"
                                                                />
                                                            )}
                                                        </button>
                                                    </div>
                                                </div>

                                                <p className="break-words">{item.answer}</p>

                                                {/* Deterministic SQL citations */}
                                                {item.citations.length > 0 && (
                                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                                        {item.citations.map((c, cIdx) => (
                                                            <span
                                                                key={`${c.label}-${cIdx}`}
                                                                className="rounded-md border border-slate-800 bg-slate-900/90 px-2 py-0.5 text-[10px] text-slate-300"
                                                            >
                                                                <span className="text-slate-500">
                                                                    {c.label}:{' '}
                                                                </span>
                                                                <strong className="font-semibold text-slate-100">
                                                                    {c.value}
                                                                </strong>
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}

                                                {/* Stale score re-ask prompt */}
                                                {scoreAdvanced && (
                                                    <div className="mt-2">
                                                        <button
                                                            type="button"
                                                            disabled={asking || cooldownSec > 0}
                                                            onClick={() =>
                                                                void submitQuestion(item.question)
                                                            }
                                                            className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                                                        >
                                                            <RefreshCw
                                                                className="h-2.5 w-2.5"
                                                                aria-hidden="true"
                                                            />
                                                            Score updated • Re-ask
                                                        </button>
                                                    </div>
                                                )}

                                                {/* Clickable in-scope follow-up chips on latest reply */}
                                                {isLatest &&
                                                    item.followUps.length > 0 &&
                                                    isAuthenticated && (
                                                        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-800/80 pt-2">
                                                            {item.followUps.map((followUp) => (
                                                                <button
                                                                    key={followUp}
                                                                    type="button"
                                                                    disabled={asking || cooldownSec > 0}
                                                                    onClick={() =>
                                                                        void submitQuestion(followUp)
                                                                    }
                                                                    className="rounded-full border border-slate-700/80 bg-slate-900/70 px-2.5 py-0.5 text-[10px] font-medium text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50"
                                                                >
                                                                    {followUp}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}

                        {cycleAdvancedSinceLast && lastItem && (
                            <div className="flex items-center gap-2 py-1 text-[10px] font-medium text-amber-300/90">
                                <span className="h-px flex-1 bg-amber-500/25" />
                                <span>
                                    New match cycle started (Cycle {currentCycle}) — earlier
                                    answers are from Cycle {lastItem.asOf.cycleNumber}
                                </span>
                                <span className="h-px flex-1 bg-amber-500/25" />
                            </div>
                        )}

                        {asking && (
                            <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-400">
                                <Loader2
                                    className="h-3.5 w-3.5 animate-spin text-emerald-400"
                                    aria-hidden="true"
                                />
                                Querying live match stats…
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Footer: errors, cooldown & auth-gated input */}
            <div className="border-t border-slate-800 px-3.5 py-3">
                {cooldownSec > 0 ? (
                    <div
                        role="status"
                        className="mb-2.5 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                    >
                        <Clock className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                        <span>
                            Rate limit active — you can ask again in{' '}
                            <strong className="font-mono text-white">{cooldownSec}s</strong>.
                        </span>
                    </div>
                ) : error ? (
                    <div
                        role="alert"
                        className="mb-2.5 flex items-start justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                    >
                        <div className="flex items-start gap-2">
                            <AlertCircle
                                className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                                aria-hidden="true"
                            />
                            <span>{error}</span>
                        </div>
                        {lastFailedQuestion && isAuthenticated && (
                            <button
                                type="button"
                                onClick={() => void submitQuestion(lastFailedQuestion)}
                                className="shrink-0 rounded-lg border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-100 hover:bg-rose-500/30"
                            >
                                Retry
                            </button>
                        )}
                    </div>
                ) : null}

                {!isAuthenticated ? (
                    <button
                        type="button"
                        onClick={() => openAuthModal('login')}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                    >
                        <LogIn className="h-4 w-4" aria-hidden="true" />
                        Sign in to ask the match
                    </button>
                ) : (
                    <form onSubmit={handleSubmit} className="space-y-1">
                        <div className="flex items-center gap-2">
                            <label htmlFor="ask-match-input" className="sr-only">
                                Ask a question about this match
                            </label>
                            <input
                                id="ask-match-input"
                                type="text"
                                value={question}
                                maxLength={300}
                                disabled={asking || cooldownSec > 0}
                                onChange={(e) => setQuestion(e.target.value)}
                                placeholder={
                                    cooldownSec > 0
                                        ? `Wait ${cooldownSec}s…`
                                        : 'e.g., Who is the top scorer?'
                                }
                                className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
                            />
                            <button
                                type="submit"
                                disabled={
                                    asking ||
                                    cooldownSec > 0 ||
                                    question.trim().length < 2
                                }
                                aria-label="Submit match question"
                                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {asking ? (
                                    <Loader2
                                        className="h-4 w-4 animate-spin"
                                        aria-hidden="true"
                                    />
                                ) : (
                                    <Send className="h-4 w-4" aria-hidden="true" />
                                )}
                            </button>
                        </div>
                        {question.length >= 240 && (
                            <p
                                className={`text-right text-[10px] ${question.length >= 290 ? 'text-amber-300' : 'text-slate-500'
                                    }`}
                            >
                                {question.length}/300
                            </p>
                        )}
                    </form>
                )}
            </div>
        </section>
    );
}
