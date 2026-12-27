import {
    type FormEvent,
    type KeyboardEvent,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    AlertCircle,
    ArrowDown,
    Check,
    Clock,
    CornerUpLeft,
    Loader2,
    LogIn,
    MessageSquare,
    Send,
    Shield,
    ShieldAlert,
    SmilePlus,
    Trash2,
    VolumeX,
    X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';
import { compareChatIds } from '../hooks/useMatchStream';
import type {
    BallRecord,
    ChatMessageRecord,
    ChatReactionEmoji,
    ChatReactionSummary,
} from '../types/api';

interface FanChatPanelProps {
    matchId: string;
    messages: ChatMessageRecord[];
    balls: BallRecord[];
    hasMore: boolean;
    loadingOlder: boolean;
    onLoadOlder: () => Promise<void>;
    onMessageSent: (message: ChatMessageRecord) => void;
    onMessageDeleted: (messageId: string) => void;
    onReactionsUpdated: (
        messageId: string,
        reactions: ChatReactionSummary[]
    ) => void;
}

const REACTION_EMOJIS: ChatReactionEmoji[] = [
    '🔥',
    '👏',
    '😱',
    '😂',
    '🏏',
    '💔',
];

const AVATAR_PALETTES = [
    'bg-emerald-500/20 text-emerald-300 ring-emerald-500/30',
    'bg-sky-500/20 text-sky-300 ring-sky-500/30',
    'bg-amber-500/20 text-amber-300 ring-amber-500/30',
    'bg-rose-500/20 text-rose-300 ring-rose-500/30',
    'bg-violet-500/20 text-violet-300 ring-violet-500/30',
    'bg-cyan-500/20 text-cyan-300 ring-cyan-500/30',
    'bg-orange-500/20 text-orange-300 ring-orange-500/30',
    'bg-fuchsia-500/20 text-fuchsia-300 ring-fuchsia-500/30',
];

const GROUP_WINDOW_MS = 2 * 60 * 1000;

const CATEGORY_LABELS: Record<string, string> = {
    abuse: 'Abuse',
    hate_speech: 'Hate speech',
    harassment: 'Harassment',
    threat: 'Threat',
    profanity: 'Profanity',
    spam: 'Spam / Link',
};

type TimelineItem =
    | {
          kind: 'message';
          key: string;
          message: ChatMessageRecord;
          grouped: boolean;
      }
    | {
          kind: 'divider';
          key: string;
          tone: 'wicket' | 'over';
          label: string;
          timestampMs: number;
      };

function parseTimestampMs(iso?: string): number | null {
    if (!iso) return null;
    const ms = new Date(iso).getTime();
    return Number.isNaN(ms) ? null : ms;
}

function formatTime(iso: string): string {
    const ms = parseTimestampMs(iso);
    if (ms === null) return '';
    return new Date(ms).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
    });
}

function formatFullDateTime(iso: string): string {
    const ms = parseTimestampMs(iso);
    if (ms === null) return '';
    return new Date(ms).toLocaleString();
}

function getAvatarPalette(userId: string): string {
    let hash = 0;
    for (let i = 0; i < userId.length; i++) {
        hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
    }
    return AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
}

function getInitials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function generateClientMessageId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `cmsg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function FanChatPanel({
    matchId,
    messages,
    balls,
    hasMore,
    loadingOlder,
    onLoadOlder,
    onMessageSent,
    onMessageDeleted,
    onReactionsUpdated,
}: FanChatPanelProps) {
    const { user, isAuthenticated, openAuthModal } = useAuth();
    const isAdmin = user?.role === 'admin';

    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [moderationWarning, setModerationWarning] = useState<{
        message: string;
        category: string | null;
    } | null>(null);
    const [error, setError] = useState<{
        message: string;
        isAuthError?: boolean;
    } | null>(null);
    const [adminNotice, setAdminNotice] = useState<string | null>(null);
    const [cooldownSec, setCooldownSec] = useState(0);
    const [quota, setQuota] = useState<{ remaining: number; limit: number } | null>(
        null
    );
    const [isNearBottom, setIsNearBottom] = useState(true);
    const [unseenBelowCount, setUnseenBelowCount] = useState(0);

    const [replyTarget, setReplyTarget] = useState<ChatMessageRecord | null>(null);
    const [pickerMsgId, setPickerMsgId] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [muteMenuMsgId, setMuteMenuMsgId] = useState<string | null>(null);
    const [mutingUserId, setMutingUserId] = useState<string | null>(null);
    const [highlightedId, setHighlightedId] = useState<string | null>(null);
    const [reactingKey, setReactingKey] = useState<string | null>(null);

    const listRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const lastSeenBottomIdRef = useRef<string | null>(null);
    const clientMsgIdRef = useRef<string | null>(null);
    const clientMsgDraftRef = useRef<string>('');
    const highlightTimerRef = useRef<number | null>(null);
    const adminNoticeTimerRef = useRef<number | null>(null);
    const isNearBottomRef = useRef(true);

    useEffect(() => {
        isNearBottomRef.current = isNearBottom;
    }, [isNearBottom]);

    // Close popovers on Escape or outside click
    useEffect(() => {
        if (!pickerMsgId && !muteMenuMsgId && !confirmDeleteId) return;

        function onKeyDown(e: globalThis.KeyboardEvent) {
            if (e.key === 'Escape') {
                setPickerMsgId(null);
                setMuteMenuMsgId(null);
                setConfirmDeleteId(null);
            }
        }
        function onClick() {
            setPickerMsgId(null);
            setMuteMenuMsgId(null);
            setConfirmDeleteId(null);
        }

        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('click', onClick);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('click', onClick);
        };
    }, [pickerMsgId, muteMenuMsgId, confirmDeleteId]);

    useEffect(() => {
        return () => {
            if (highlightTimerRef.current !== null) {
                window.clearTimeout(highlightTimerRef.current);
            }
            if (adminNoticeTimerRef.current !== null) {
                window.clearTimeout(adminNoticeTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (cooldownSec <= 0) return;
        const timer = window.setInterval(() => {
            setCooldownSec((s) => (s <= 1 ? 0 : s - 1));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [cooldownSec]);

    // Interleave high-signal match moments (wickets & end-of-over) cleanly without polluting DB
    const timelineItems = useMemo<TimelineItem[]>(() => {
        if (messages.length === 0) return [];

        const firstMsgMs = parseTimestampMs(messages[0].createdAt);
        const dividers: Array<Extract<TimelineItem, { kind: 'divider' }>> = [];

        if (firstMsgMs !== null) {
            for (const ball of balls) {
                const ballMs = parseTimestampMs(ball.createdAt);
                if (ballMs === null || ballMs < firstMsgMs) continue;

                if (ball.isWicket) {
                    const outBatter = ball.dismissedBatter ?? ball.striker;
                    dividers.push({
                        kind: 'divider',
                        key: `div-w-${ball.seq}`,
                        tone: 'wicket',
                        label: `WICKET • ${outBatter} (${ball.overNumber - 1}.${ball.ballInOver})`,
                        timestampMs: ballMs,
                    });
                } else if (ball.isLegal && ball.ballInOver === 6) {
                    dividers.push({
                        kind: 'divider',
                        key: `div-o-${ball.seq}`,
                        tone: 'over',
                        label: `End of Over ${ball.overNumber} • Inn ${ball.innings}`,
                        timestampMs: ballMs,
                    });
                }
            }
            dividers.sort((a, b) => a.timestampMs - b.timestampMs);
        }

        const items: TimelineItem[] = [];
        let divIdx = 0;

        for (const msg of messages) {
            const msgMs = parseTimestampMs(msg.createdAt) ?? 0;
            while (
                divIdx < dividers.length &&
                dividers[divIdx].timestampMs <= msgMs
            ) {
                items.push(dividers[divIdx]);
                divIdx += 1;
            }

            const prev = items.length > 0 ? items[items.length - 1] : null;
            const prevMsg = prev?.kind === 'message' ? prev.message : null;
            const prevMs = prevMsg ? parseTimestampMs(prevMsg.createdAt) : null;
            const grouped = Boolean(
                prevMsg &&
                    prevMsg.userId === msg.userId &&
                    !msg.replyTo &&
                    prevMs !== null &&
                    Math.abs(msgMs - prevMs) <= GROUP_WINDOW_MS
            );

            items.push({
                kind: 'message',
                key: `msg-${msg.id}`,
                message: msg,
                grouped,
            });
        }

        while (divIdx < dividers.length) {
            items.push(dividers[divIdx]);
            divIdx += 1;
        }

        return items;
    }, [messages, balls]);

    // Auto-scroll when near bottom; otherwise count unseen newer messages accurately by ID
    useEffect(() => {
        const newestId =
            messages.length > 0 ? messages[messages.length - 1].id : null;

        if (isNearBottomRef.current) {
            if (listRef.current) {
                listRef.current.scrollTop = listRef.current.scrollHeight;
            }
            lastSeenBottomIdRef.current = newestId;
            setUnseenBelowCount(0);
            return;
        }

        const lastSeen = lastSeenBottomIdRef.current;
        if (!lastSeen) {
            lastSeenBottomIdRef.current = newestId;
            return;
        }

        const addedBelow = messages.reduce((count, m) => {
            if (compareChatIds(m.id, lastSeen) > 0) return count + 1;
            return count;
        }, 0);
        setUnseenBelowCount(addedBelow);
    }, [messages]);

    function showTempAdminNotice(notice: string) {
        setAdminNotice(notice);
        if (adminNoticeTimerRef.current !== null) {
            window.clearTimeout(adminNoticeTimerRef.current);
        }
        adminNoticeTimerRef.current = window.setTimeout(() => {
            setAdminNotice(null);
        }, 3500);
    }

    function handleScroll() {
        const el = listRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        const nearBottom = distanceFromBottom < 80;
        isNearBottomRef.current = nearBottom;
        setIsNearBottom(nearBottom);
        if (nearBottom) {
            const newestId =
                messages.length > 0 ? messages[messages.length - 1].id : null;
            lastSeenBottomIdRef.current = newestId;
            setUnseenBelowCount(0);
        }
    }

    function scrollToBottom() {
        if (listRef.current) {
            listRef.current.scrollTop = listRef.current.scrollHeight;
            isNearBottomRef.current = true;
            setIsNearBottom(true);
            setUnseenBelowCount(0);
            lastSeenBottomIdRef.current =
                messages.length > 0 ? messages[messages.length - 1].id : null;
        }
    }

    async function handleLoadOlder() {
        const el = listRef.current;
        const prevScrollHeight = el?.scrollHeight ?? 0;
        const prevScrollTop = el?.scrollTop ?? 0;

        await onLoadOlder();

        window.requestAnimationFrame(() => {
            if (!listRef.current) return;
            const delta = listRef.current.scrollHeight - prevScrollHeight;
            listRef.current.scrollTop = prevScrollTop + Math.max(0, delta);
        });
    }

    function jumpToMessage(messageId: string) {
        const el = listRef.current?.querySelector(
            `[data-chat-msg-id="${CSS.escape(messageId)}"]`
        );
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedId(messageId);
        if (highlightTimerRef.current !== null) {
            window.clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = window.setTimeout(() => {
            setHighlightedId(null);
        }, 1600);
    }

    function focusInputSoon() {
        window.requestAnimationFrame(() => {
            inputRef.current?.focus();
        });
    }

    function captureQuotaHeaders(res: Response) {
        const limitRaw = res.headers.get('x-ratelimit-limit');
        const remRaw = res.headers.get('x-ratelimit-remaining');
        if (limitRaw !== null && remRaw !== null) {
            const limit = Number(limitRaw);
            const remaining = Number(remRaw);
            if (Number.isFinite(limit) && Number.isFinite(remaining) && limit > 0) {
                setQuota({ limit, remaining });
            }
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

        // Keep the same clientMessageId when retrying the exact same failed draft
        if (!clientMsgIdRef.current || clientMsgDraftRef.current !== trimmed) {
            clientMsgIdRef.current = generateClientMessageId();
            clientMsgDraftRef.current = trimmed;
        }

        setSending(true);
        setError(null);
        setModerationWarning(null);

        try {
            const res = await apiRequest<{ message: ChatMessageRecord }>(
                `/api/matches/${encodeURIComponent(matchId)}/chat`,
                {
                    method: 'POST',
                    body: {
                        text: trimmed,
                        clientMessageId: clientMsgIdRef.current,
                        ...(replyTarget ? { replyToId: replyTarget.id } : {}),
                    },
                    onResponse: captureQuotaHeaders,
                }
            );
            clientMsgIdRef.current = null;
            clientMsgDraftRef.current = '';
            setText('');
            setReplyTarget(null);
            onMessageSent(res.message);
            setIsNearBottom(true);
            focusInputSoon();
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 401) {
                    setError({
                        message: 'Your session expired. Sign in to continue chatting.',
                        isAuthError: true,
                    });
                } else if (err.status === 422) {
                    const rawCat =
                        typeof err.details?.category === 'string'
                            ? err.details.category
                            : null;
                    setModerationWarning({
                        message: err.message,
                        category: rawCat ? CATEGORY_LABELS[rawCat] ?? rawCat : null,
                    });
                    const mutedFor =
                        typeof err.details?.mutedForSeconds === 'number'
                            ? err.details.mutedForSeconds
                            : 0;
                    if (mutedFor > 0) {
                        setCooldownSec(mutedFor);
                    }
                    clientMsgIdRef.current = null;
                    clientMsgDraftRef.current = '';
                    focusInputSoon();
                } else if (err.status === 429) {
                    const retrySec =
                        typeof err.details?.retryAfterSeconds === 'number'
                            ? err.details.retryAfterSeconds
                            : 5;
                    setCooldownSec(Math.max(1, retrySec));
                    setError({ message: err.message });
                } else if (err.status === 410) {
                    clientMsgIdRef.current = null;
                    clientMsgDraftRef.current = '';
                    setError({ message: err.message });
                } else {
                    setError({ message: err.message });
                }
            } else {
                setError({
                    message:
                        'Unable to send message. Check your connection and retry.',
                });
            }
        } finally {
            setSending(false);
        }
    }

    async function handleToggleReaction(
        messageId: string,
        emoji: ChatReactionEmoji
    ) {
        if (!isAuthenticated) {
            openAuthModal('login');
            return;
        }
        const key = `${messageId}:${emoji}`;
        if (reactingKey === key) return;

        setReactingKey(key);
        setPickerMsgId(null);
        setError(null);
        try {
            const res = await apiRequest<{
                messageId: string;
                reactions: ChatReactionSummary[];
            }>(
                `/api/matches/${encodeURIComponent(matchId)}/chat/${encodeURIComponent(messageId)}/reactions`,
                {
                    method: 'POST',
                    body: { emoji },
                }
            );
            onReactionsUpdated(res.messageId, res.reactions);
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
                setError({
                    message: 'Your session expired. Sign in to react.',
                    isAuthError: true,
                });
            } else if (err instanceof ApiError) {
                setError({ message: err.message });
            }
        } finally {
            setReactingKey(null);
        }
    }

    async function handleAdminDelete(messageId: string) {
        if (!isAdmin || deletingId) return;
        setDeletingId(messageId);
        setConfirmDeleteId(null);
        setError(null);
        try {
            await apiRequest<{ deleted: true; messageId: string }>(
                `/api/matches/${encodeURIComponent(matchId)}/chat/${encodeURIComponent(messageId)}`,
                { method: 'DELETE' }
            );
            onMessageDeleted(messageId);
            if (replyTarget?.id === messageId) {
                setReplyTarget(null);
            }
            showTempAdminNotice('Message removed.');
        } catch (err) {
            setError({
                message:
                    err instanceof ApiError
                        ? err.message
                        : 'Failed to delete message.',
            });
        } finally {
            setDeletingId(null);
        }
    }

    async function handleAdminMute(
        targetUserId: string,
        targetName: string,
        durationSeconds: number
    ) {
        if (!isAdmin || mutingUserId) return;
        setMutingUserId(targetUserId);
        setMuteMenuMsgId(null);
        setError(null);
        try {
            await apiRequest(
                `/api/matches/${encodeURIComponent(matchId)}/chat/mutes`,
                {
                    method: 'POST',
                    body: {
                        userId: targetUserId,
                        durationSeconds,
                        reason: 'admin_mute',
                    },
                }
            );
            showTempAdminNotice(
                `Muted ${targetName} for ${Math.round(durationSeconds / 60)}m.`
            );
        } catch (err) {
            setError({
                message:
                    err instanceof ApiError
                        ? err.message
                        : 'Failed to mute user.',
            });
        } finally {
            setMutingUserId(null);
        }
    }

    function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
        if (e.key === 'Escape' && replyTarget) {
            e.preventDefault();
            setReplyTarget(null);
        }
    }

    return (
        <section
            aria-label="Live fan chat"
            className="flex h-[min(65dvh,560px)] min-h-[380px] flex-col rounded-2xl border border-slate-800 bg-slate-900/70 shadow-lg lg:h-[540px]"
        >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
                <div className="flex items-center gap-2">
                    <MessageSquare
                        className="h-4 w-4 text-emerald-400"
                        aria-hidden="true"
                    />
                    <h3 className="text-sm font-bold text-white">Fan Chat</h3>
                    {isAdmin && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                            <Shield className="h-2.5 w-2.5" aria-hidden="true" />
                            Mod
                        </span>
                    )}
                </div>
                <span className="text-[11px] text-slate-400">
                    AI Moderated • 5 msgs / 10s
                </span>
            </div>

            {adminNotice && (
                <div
                    role="status"
                    className="border-b border-emerald-500/20 bg-emerald-950/40 px-4 py-1.5 text-[11px] font-medium text-emerald-200"
                >
                    {adminNotice}
                </div>
            )}

            {/* Messages area */}
            <div className="relative min-h-0 flex-1">
                <div
                    ref={listRef}
                    onScroll={handleScroll}
                    role="log"
                    aria-live={isNearBottom ? 'polite' : 'off'}
                    aria-relevant="additions"
                    className="h-full overflow-y-auto px-3.5 py-3"
                >
                    {hasMore && messages.length > 0 && (
                        <div className="mb-3 flex justify-center">
                            <button
                                type="button"
                                onClick={() => void handleLoadOlder()}
                                disabled={loadingOlder}
                                className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-3 py-1 text-[11px] font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-60"
                            >
                                {loadingOlder ? (
                                    <Loader2
                                        className="h-3 w-3 animate-spin"
                                        aria-hidden="true"
                                    />
                                ) : null}
                                {loadingOlder
                                    ? 'Loading earlier…'
                                    : 'Load earlier messages'}
                            </button>
                        </div>
                    )}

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
                        <div className="space-y-1">
                            {timelineItems.map((item) => {
                                if (item.kind === 'divider') {
                                    return (
                                        <div
                                            key={item.key}
                                            className="my-2.5 flex items-center gap-2"
                                        >
                                            <span className="h-px flex-1 bg-slate-800" />
                                            <span
                                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold tracking-wide ${
                                                    item.tone === 'wicket'
                                                        ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30'
                                                        : 'bg-slate-800/90 text-slate-300 ring-1 ring-slate-700'
                                                }`}
                                            >
                                                {item.label}
                                            </span>
                                            <span className="h-px flex-1 bg-slate-800" />
                                        </div>
                                    );
                                }

                                const msg = item.message;
                                const isMine = user?.id === msg.userId;
                                const isMsgAdmin = msg.userRole === 'admin';
                                const reactions = msg.reactions ?? [];
                                const isHighlighted = highlightedId === msg.id;

                                return (
                                    <div
                                        key={item.key}
                                        data-chat-msg-id={msg.id}
                                        className={`group flex gap-2 ${
                                            isMine ? 'flex-row-reverse' : 'flex-row'
                                        } ${item.grouped ? 'mt-0.5' : 'mt-2.5'}`}
                                    >
                                        {/* Avatar column (hidden for own messages) */}
                                        {!isMine && (
                                            <div className="w-7 shrink-0 pt-0.5">
                                                {!item.grouped && (
                                                    <div
                                                        aria-hidden="true"
                                                        className={`flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-extrabold ring-1 ${getAvatarPalette(
                                                            msg.userId
                                                        )}`}
                                                    >
                                                        {getInitials(msg.userName)}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        <div
                                            className={`flex min-w-0 max-w-[82%] flex-col ${
                                                isMine ? 'items-end' : 'items-start'
                                            }`}
                                        >
                                            <div
                                                className={`relative rounded-2xl px-3 py-1.5 text-xs leading-relaxed transition ${
                                                    isMine
                                                        ? 'rounded-br-sm bg-emerald-500/20 text-emerald-50 ring-1 ring-emerald-500/30'
                                                        : 'rounded-bl-sm bg-slate-950/90 text-slate-200 ring-1 ring-slate-800'
                                                } ${
                                                    isHighlighted
                                                        ? 'ring-2 ring-amber-400'
                                                        : ''
                                                }`}
                                            >
                                                {!item.grouped && (
                                                    <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                                                        <span
                                                            className={`font-bold ${
                                                                isMine
                                                                    ? 'text-emerald-300'
                                                                    : 'text-sky-300'
                                                            }`}
                                                        >
                                                            {isMine
                                                                ? 'You'
                                                                : msg.userName}
                                                        </span>
                                                        {isMsgAdmin && (
                                                            <span
                                                                title="Admin moderator"
                                                                className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-px text-[9px] font-bold text-amber-300"
                                                            >
                                                                <Shield
                                                                    className="h-2.5 w-2.5"
                                                                    aria-hidden="true"
                                                                />
                                                                Admin
                                                            </span>
                                                        )}
                                                        <time
                                                            dateTime={msg.createdAt}
                                                            title={formatFullDateTime(
                                                                msg.createdAt
                                                            )}
                                                            className="text-slate-500"
                                                        >
                                                            {formatTime(msg.createdAt)}
                                                        </time>
                                                    </div>
                                                )}

                                                {/* Reply quote preview */}
                                                {msg.replyTo && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            !msg.replyTo?.isDeleted &&
                                                            jumpToMessage(
                                                                msg.replyTo!.id
                                                            )
                                                        }
                                                        disabled={msg.replyTo.isDeleted}
                                                        className={`mb-1 block w-full rounded-lg border-l-2 px-2 py-1 text-left text-[11px] ${
                                                            isMine
                                                                ? 'border-emerald-400/70 bg-emerald-950/50 text-emerald-100/80'
                                                                : 'border-sky-400/70 bg-slate-900/90 text-slate-300/90'
                                                        } disabled:cursor-default`}
                                                    >
                                                        {msg.replyTo.isDeleted ? (
                                                            <span className="italic text-slate-400">
                                                                Message removed
                                                            </span>
                                                        ) : (
                                                            <>
                                                                <span className="font-semibold">
                                                                    {msg.replyTo.userName}:{' '}
                                                                </span>
                                                                <span className="opacity-85">
                                                                    {msg.replyTo.textPreview}
                                                                </span>
                                                            </>
                                                        )}
                                                    </button>
                                                )}

                                                <p className="break-words text-sm [overflow-wrap:anywhere]">
                                                    {msg.text}
                                                </p>

                                                {/* Emoji reaction picker popover */}
                                                {pickerMsgId === msg.id && (
                                                    <div
                                                        onClick={(e) =>
                                                            e.stopPropagation()
                                                        }
                                                        role="menu"
                                                        aria-label="Add reaction"
                                                        className={`absolute -top-10 z-20 flex items-center gap-0.5 rounded-full border border-slate-700 bg-slate-900 p-1 shadow-xl ${
                                                            isMine
                                                                ? 'right-0'
                                                                : 'left-0'
                                                        }`}
                                                    >
                                                        {REACTION_EMOJIS.map(
                                                            (emoji) => (
                                                                <button
                                                                    key={emoji}
                                                                    type="button"
                                                                    onClick={() =>
                                                                        void handleToggleReaction(
                                                                            msg.id,
                                                                            emoji
                                                                        )
                                                                    }
                                                                    aria-label={`React with ${emoji}`}
                                                                    className="flex h-7 w-7 items-center justify-center rounded-full text-sm transition hover:bg-slate-800"
                                                                >
                                                                    {emoji}
                                                                </button>
                                                            )
                                                        )}
                                                    </div>
                                                )}

                                                {/* Admin mute duration menu */}
                                                {isAdmin && muteMenuMsgId === msg.id && (
                                                    <div
                                                        onClick={(e) =>
                                                            e.stopPropagation()
                                                        }
                                                        role="menu"
                                                        aria-label={`Mute ${msg.userName}`}
                                                        className={`absolute -top-10 z-20 flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] font-bold shadow-xl ${
                                                            isMine
                                                                ? 'right-0'
                                                                : 'left-0'
                                                        }`}
                                                    >
                                                        <span className="px-1 text-slate-400">
                                                            Mute:
                                                        </span>
                                                        {[
                                                            { label: '1m', sec: 60 },
                                                            { label: '5m', sec: 300 },
                                                            { label: '30m', sec: 1800 },
                                                        ].map((opt) => (
                                                            <button
                                                                key={opt.sec}
                                                                type="button"
                                                                onClick={() =>
                                                                    void handleAdminMute(
                                                                        msg.userId,
                                                                        msg.userName,
                                                                        opt.sec
                                                                    )
                                                                }
                                                                className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-200 hover:bg-rose-500/35"
                                                            >
                                                                {opt.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Reactions + action bar */}
                                            <div
                                                className={`mt-0.5 flex flex-wrap items-center gap-1 ${
                                                    isMine
                                                        ? 'justify-end'
                                                        : 'justify-start'
                                                }`}
                                            >
                                                {reactions.map((r) => (
                                                    <button
                                                        key={r.emoji}
                                                        type="button"
                                                        onClick={() =>
                                                            void handleToggleReaction(
                                                                msg.id,
                                                                r.emoji
                                                            )
                                                        }
                                                        disabled={
                                                            reactingKey ===
                                                            `${msg.id}:${r.emoji}`
                                                        }
                                                        aria-pressed={Boolean(
                                                            r.reactedByMe
                                                        )}
                                                        aria-label={`${r.emoji} ${r.count} reaction${
                                                            r.count === 1 ? '' : 's'
                                                        }`}
                                                        className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold transition ${
                                                            r.reactedByMe
                                                                ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-500/40'
                                                                : 'bg-slate-800/80 text-slate-300 ring-1 ring-slate-700/80 hover:bg-slate-700'
                                                        }`}
                                                    >
                                                        <span>{r.emoji}</span>
                                                        <span className="font-mono text-[10px]">
                                                            {r.count}
                                                        </span>
                                                    </button>
                                                ))}

                                                <div className="inline-flex items-center gap-0.5 opacity-80 transition group-hover:opacity-100 focus-within:opacity-100 sm:opacity-0">
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setMuteMenuMsgId(null);
                                                            setConfirmDeleteId(null);
                                                            setPickerMsgId((cur) =>
                                                                cur === msg.id
                                                                    ? null
                                                                    : msg.id
                                                            );
                                                        }}
                                                        aria-label="Add emoji reaction"
                                                        title="React"
                                                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                                                    >
                                                        <SmilePlus
                                                            className="h-3.5 w-3.5"
                                                            aria-hidden="true"
                                                        />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setReplyTarget(msg);
                                                            focusInputSoon();
                                                        }}
                                                        aria-label={`Reply to ${msg.userName}`}
                                                        title="Reply"
                                                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                                                    >
                                                        <CornerUpLeft
                                                            className="h-3.5 w-3.5"
                                                            aria-hidden="true"
                                                        />
                                                    </button>

                                                    {/* Admin-only controls (never shown to regular fans) */}
                                                    {isAdmin &&
                                                        !isMsgAdmin &&
                                                        msg.userId !== user?.id && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setPickerMsgId(
                                                                        null
                                                                    );
                                                                    setConfirmDeleteId(
                                                                        null
                                                                    );
                                                                    setMuteMenuMsgId(
                                                                        (cur) =>
                                                                            cur ===
                                                                            msg.id
                                                                                ? null
                                                                                : msg.id
                                                                    );
                                                                }}
                                                                disabled={
                                                                    mutingUserId ===
                                                                    msg.userId
                                                                }
                                                                aria-label={`Mute ${msg.userName}`}
                                                                title="Mute fan"
                                                                className="rounded p-1 text-slate-400 hover:bg-rose-950/70 hover:text-rose-300"
                                                            >
                                                                <VolumeX
                                                                    className="h-3.5 w-3.5"
                                                                    aria-hidden="true"
                                                                />
                                                            </button>
                                                        )}

                                                    {isAdmin &&
                                                        (confirmDeleteId ===
                                                        msg.id ? (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    void handleAdminDelete(
                                                                        msg.id
                                                                    );
                                                                }}
                                                                disabled={
                                                                    deletingId ===
                                                                    msg.id
                                                                }
                                                                aria-label="Confirm delete message"
                                                                className="inline-flex items-center gap-0.5 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500"
                                                            >
                                                                <Check
                                                                    className="h-3 w-3"
                                                                    aria-hidden="true"
                                                                />
                                                                Delete
                                                            </button>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setPickerMsgId(
                                                                        null
                                                                    );
                                                                    setMuteMenuMsgId(
                                                                        null
                                                                    );
                                                                    setConfirmDeleteId(
                                                                        msg.id
                                                                    );
                                                                }}
                                                                disabled={
                                                                    deletingId ===
                                                                    msg.id
                                                                }
                                                                aria-label="Delete message"
                                                                title="Delete message (Admin)"
                                                                className="rounded p-1 text-slate-400 hover:bg-rose-950/70 hover:text-rose-300"
                                                            >
                                                                <Trash2
                                                                    className="h-3.5 w-3.5"
                                                                    aria-hidden="true"
                                                                />
                                                            </button>
                                                        ))}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {!isNearBottom && messages.length > 0 && (
                    <button
                        type="button"
                        onClick={scrollToBottom}
                        className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-slate-800/95 px-3 py-1 text-[11px] font-semibold text-slate-100 shadow-lg ring-1 ring-slate-700 hover:bg-slate-700"
                    >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                        {unseenBelowCount > 0
                            ? `${unseenBelowCount} new message${
                                  unseenBelowCount === 1 ? '' : 's'
                              }`
                            : 'Latest messages'}
                    </button>
                )}
            </div>

            {/* Footer: feedback banners + composer */}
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
                        <div className="min-w-0">
                            {moderationWarning.category && (
                                <span className="mr-1.5 inline-block rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300">
                                    {moderationWarning.category}
                                </span>
                            )}
                            <span>{moderationWarning.message}</span>
                        </div>
                    </div>
                )}

                {cooldownSec > 0 ? (
                    <div
                        role="status"
                        aria-live="polite"
                        className="mb-2.5 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                    >
                        <Clock
                            className="h-4 w-4 shrink-0 text-rose-400"
                            aria-hidden="true"
                        />
                        <span>
                            {(error?.message ?? 'Slow down! Rate limit active.').replace(
                                /\s*Try again in \d+s\.?/i,
                                ''
                            )}{' '}
                            You can send again in{' '}
                            <strong className="font-mono text-white">
                                {cooldownSec}s
                            </strong>{' '}
                            (keep drafting below).
                        </span>
                    </div>
                ) : error ? (
                    <div
                        role="alert"
                        className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                    >
                        <div className="flex items-start gap-2">
                            <AlertCircle
                                className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                                aria-hidden="true"
                            />
                            <span>{error.message}</span>
                        </div>
                        {error.isAuthError && (
                            <button
                                type="button"
                                onClick={() => openAuthModal('login')}
                                className="shrink-0 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-emerald-400"
                            >
                                Sign in
                            </button>
                        )}
                    </div>
                ) : null}

                {replyTarget && (
                    <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-950/80 px-2.5 py-1.5 text-[11px] text-slate-300">
                        <div className="flex min-w-0 items-center gap-1.5">
                            <CornerUpLeft
                                className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                                aria-hidden="true"
                            />
                            <span className="truncate">
                                Replying to{' '}
                                <strong className="text-white">
                                    {replyTarget.userName}
                                </strong>
                                : {replyTarget.text}
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => setReplyTarget(null)}
                            aria-label="Cancel reply"
                            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                        >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                    </div>
                )}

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
                    <>
                        <form
                            onSubmit={(e) => void handleSubmit(e)}
                            className="flex items-center gap-2"
                        >
                            <label htmlFor="fan-chat-input" className="sr-only">
                                Write a fan chat message
                            </label>
                            <input
                                ref={inputRef}
                                id="fan-chat-input"
                                type="text"
                                value={text}
                                maxLength={500}
                                disabled={sending}
                                onKeyDown={handleInputKeyDown}
                                onChange={(e) => {
                                    setText(e.target.value);
                                    if (moderationWarning)
                                        setModerationWarning(null);
                                }}
                                placeholder={
                                    cooldownSec > 0
                                        ? `Draft your next message (send in ${cooldownSec}s)…`
                                        : replyTarget
                                        ? `Reply to ${replyTarget.userName}…`
                                        : 'Cheer a boundary or react live…'
                                }
                                className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
                            />
                            <button
                                type="submit"
                                disabled={
                                    sending ||
                                    cooldownSec > 0 ||
                                    text.trim().length === 0
                                }
                                aria-label="Send chat message"
                                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {sending ? (
                                    <Loader2
                                        className="h-4 w-4 animate-spin"
                                        aria-hidden="true"
                                    />
                                ) : cooldownSec > 0 ? (
                                    <span className="font-mono text-xs font-black">
                                        {cooldownSec}
                                    </span>
                                ) : (
                                    <Send
                                        className="h-4 w-4"
                                        aria-hidden="true"
                                    />
                                )}
                            </button>
                        </form>
                        {(text.length >= 400 ||
                            (quota !== null && quota.remaining <= 2)) && (
                            <div className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-slate-400">
                                <span>
                                    {quota !== null && quota.remaining <= 2
                                        ? `${quota.remaining}/${quota.limit} messages left in window`
                                        : ''}
                                </span>
                                <span
                                    className={
                                        text.length >= 480
                                            ? 'font-semibold text-amber-300'
                                            : ''
                                    }
                                >
                                    {text.length >= 400 ? `${text.length}/500` : ''}
                                </span>
                            </div>
                        )}
                    </>
                )}
            </div>
        </section>
    );
}
