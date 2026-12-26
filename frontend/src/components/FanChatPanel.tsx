import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
    AlertCircle,
    ArrowDown,
    Clock,
    Loader2,
    LogIn,
    MessageSquare,
    Send,
    ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';
import type { ChatMessageRecord } from '../types/api';

interface FanChatPanelProps {
    matchId: string;
    messages: ChatMessageRecord[];
    onMessageSent: (message: ChatMessageRecord) => void;
}

function formatTime(iso: string): string {
    try {
        return new Date(iso).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return '';
    }
}

export function FanChatPanel({
    matchId,
    messages,
    onMessageSent,
}: FanChatPanelProps) {
    const { user, isAuthenticated, openAuthModal } = useAuth();
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [moderationWarning, setModerationWarning] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cooldownSec, setCooldownSec] = useState(0);
    const [isNearBottom, setIsNearBottom] = useState(true);

    const listRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (cooldownSec <= 0) return;
        const timer = window.setInterval(() => {
            setCooldownSec((s) => (s <= 1 ? 0 : s - 1));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [cooldownSec]);

    useEffect(() => {
        if (isNearBottom && listRef.current) {
            listRef.current.scrollTop = listRef.current.scrollHeight;
        }
    }, [messages.length, isNearBottom]);

    function handleScroll() {
        const el = listRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        setIsNearBottom(distanceFromBottom < 80);
    }

    function scrollToBottom() {
        if (listRef.current) {
            listRef.current.scrollTop = listRef.current.scrollHeight;
            setIsNearBottom(true);
        }
    }

    async function handleSubmit(e: FormEvent) {
        e.preventDefault();
        const trimmed = text.trim();
        if (!trimmed || sending || cooldownSec > 0) return;

        if (!isAuthenticated) {
            openAuthModal('login');
            return;
        }

        setSending(true);
        setError(null);
        setModerationWarning(null);

        try {
            const res = await apiRequest<{ message: ChatMessageRecord }>(
                `/api/matches/${encodeURIComponent(matchId)}/chat`,
                {
                    method: 'POST',
                    body: { text: trimmed },
                }
            );
            setText('');
            onMessageSent(res.message);
            setIsNearBottom(true);
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 422) {
                    setModerationWarning(err.message);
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
                setError('Unable to send message. Check your connection and retry.');
            }
        } finally {
            setSending(false);
        }
    }

    return (
        <section
            aria-label="Live fan chat"
            className="flex h-[540px] flex-col rounded-2xl border border-slate-800 bg-slate-900/70 shadow-lg"
        >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
                <div className="flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-white">Fan Chat</h3>
                </div>
                <span className="text-[11px] text-slate-400">
                    AI Moderated • 5 msgs / 10s
                </span>
            </div>

            {/* Messages area */}
            <div className="relative min-h-0 flex-1">
                <div
                    ref={listRef}
                    onScroll={handleScroll}
                    role="log"
                    aria-live="polite"
                    aria-relevant="additions"
                    className="h-full space-y-2.5 overflow-y-auto px-4 py-3"
                >
                    {messages.length === 0 ? (
                        <div className="flex h-full flex-col items-center justify-center text-center">
                            <MessageSquare
                                className="h-7 w-7 text-slate-700"
                                aria-hidden="true"
                            />
                            <p className="mt-2 text-xs font-semibold text-slate-300">
                                Stadium chat is quiet
                            </p>
                            <p className="mt-1 text-[11px] text-slate-500">
                                Be the first fan to react to the match!
                            </p>
                        </div>
                    ) : (
                        messages.map((msg) => {
                            const isMine = user?.id === msg.userId;
                            return (
                                <div
                                    key={msg.id}
                                    className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                                >
                                    <div
                                        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${isMine
                                            ? 'rounded-br-sm bg-emerald-500/20 text-emerald-50 ring-1 ring-emerald-500/30'
                                            : 'rounded-bl-sm bg-slate-950/90 text-slate-200 ring-1 ring-slate-800'
                                            }`}
                                    >
                                        <div className="mb-0.5 flex items-center gap-2 text-[10px]">
                                            <span
                                                className={`font-bold ${isMine ? 'text-emerald-300' : 'text-sky-300'
                                                    }`}
                                            >
                                                {isMine ? 'You' : msg.userName}
                                            </span>
                                            <span className="text-slate-500">
                                                {formatTime(msg.createdAt)}
                                            </span>
                                        </div>
                                        <p className="break-words text-sm">{msg.text}</p>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>

                {!isNearBottom && messages.length > 0 && (
                    <button
                        type="button"
                        onClick={scrollToBottom}
                        className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-slate-800/95 px-3 py-1 text-[11px] font-semibold text-slate-100 shadow-lg ring-1 ring-slate-700 hover:bg-slate-700"
                    >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                        Latest messages
                    </button>
                )}
            </div>

            {/* Inline moderation (422) & rate-limit (429) feedback */}
            <div className="border-t border-slate-800 px-3.5 py-3">
                {moderationWarning && (
                    <div
                        role="alert"
                        className="mb-2.5 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-200"
                    >
                        <ShieldAlert
                            className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                            aria-hidden="true"
                        />
                        <span>{moderationWarning}</span>
                    </div>
                )}

                {cooldownSec > 0 ? (
                    <div
                        role="status"
                        aria-live="polite"
                        className="mb-2.5 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                    >
                        <Clock className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                        <span>
                            Slow down! Rate limit active — you can chat again in{' '}
                            <strong className="font-mono text-white">{cooldownSec}s</strong>.
                        </span>
                    </div>
                ) : error ? (
                    <div
                        role="alert"
                        className="mb-2.5 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                    >
                        <AlertCircle
                            className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                            aria-hidden="true"
                        />
                        <span>{error}</span>
                    </div>
                ) : null}

                {!isAuthenticated ? (
                    <button
                        type="button"
                        onClick={() => openAuthModal('login')}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                    >
                        <LogIn className="h-4 w-4" aria-hidden="true" />
                        Sign in to join fan chat
                    </button>
                ) : (
                    <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center gap-2">
                        <label htmlFor="fan-chat-input" className="sr-only">
                            Write a fan chat message
                        </label>
                        <input
                            id="fan-chat-input"
                            type="text"
                            value={text}
                            maxLength={500}
                            disabled={sending || cooldownSec > 0}
                            onChange={(e) => {
                                setText(e.target.value);
                                if (moderationWarning) setModerationWarning(null);
                            }}
                            placeholder={
                                cooldownSec > 0
                                    ? `Wait ${cooldownSec}s…`
                                    : 'Cheer a boundary or react live…'
                            }
                            className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
                        />
                        <button
                            type="submit"
                            disabled={sending || cooldownSec > 0 || text.trim().length === 0}
                            aria-label="Send chat message"
                            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {sending ? (
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                                <Send className="h-4 w-4" aria-hidden="true" />
                            )}
                        </button>
                    </form>
                )}
            </div>
        </section>
    );
}