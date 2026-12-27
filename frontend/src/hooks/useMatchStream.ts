import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import type {
    BallRecord,
    ChatListResponse,
    ChatMessageRecord,
    ChatReactionSummary,
    InningsSummaryRecord,
    LeaderboardEntry,
    LeaderboardResponse,
    MatchScoreboard,
    PredictionBucket,
    PredictionRecord,
    WsServerEvent,
} from '../types/api';

export type ConnectionStatus =
    | 'connecting'
    | 'live'
    | 'reconnecting'
    | 'offline';

export interface OverScoredNotice {
    innings: 1 | 2;
    overNumber: number;
    runsInOver: number;
    actualBucket: PredictionBucket;
    scoredCount: number;
    receivedAt: number;
}

export interface MatchStreamState {
    scoreboard: MatchScoreboard | null;
    balls: BallRecord[];
    chatMessages: ChatMessageRecord[];
    hasMoreChat: boolean;
    loadingOlderChat: boolean;
    leaderboard: LeaderboardEntry[];
    myPredictions: PredictionRecord[];
    summaries: InningsSummaryRecord[];
    lastSeq: number;
    connectionStatus: ConnectionStatus;
    reconnectAttempt: number;
    caughtUpCount: number;
    lastOverScored: OverScoredNotice | null;
    loading: boolean;
    error: string | null;
    retry: () => void;
    refreshLeaderboard: () => Promise<void>;
    loadOlderChatMessages: () => Promise<void>;
    addLocalPrediction: (prediction: PredictionRecord) => void;
    appendLocalChatMessage: (message: ChatMessageRecord) => void;
    removeLocalChatMessage: (messageId: string) => void;
    updateChatMessageReactions: (
        messageId: string,
        reactions: ChatReactionSummary[]
    ) => void;
}

const MAX_CHAT_MESSAGES = 150;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 10_000;

export function compareChatIds(a: string, b: string): number {
    try {
        const diff = BigInt(a) - BigInt(b);
        if (diff < BigInt(0)) return -1;
        if (diff > BigInt(0)) return 1;
        return 0;
    } catch {
        return a.localeCompare(b);
    }
}

function mergeChatMessages(
    prev: ChatMessageRecord[],
    incomingList: ChatMessageRecord[],
    maxCap: number | null = MAX_CHAT_MESSAGES
): ChatMessageRecord[] {
    if (incomingList.length === 0) return prev;

    const byId = new Map<string, ChatMessageRecord>();
    for (const msg of prev) {
        byId.set(msg.id, msg);
    }

    let changed = false;
    for (const incoming of incomingList) {
        const existing = byId.get(incoming.id);
        if (!existing) {
            byId.set(incoming.id, incoming);
            changed = true;
            continue;
        }

        // Preserve existing per-user reactedByMe flag when incoming frame omits it
        const mergedReactions =
            incoming.reactions !== undefined
                ? incoming.reactions.map((r) => {
                      const prevMatch = existing.reactions?.find(
                          (e) => e.emoji === r.emoji
                      );
                      return {
                          ...r,
                          reactedByMe:
                              r.reactedByMe !== undefined
                                  ? r.reactedByMe
                                  : prevMatch?.reactedByMe ?? false,
                      };
                  })
                : existing.reactions;

        byId.set(incoming.id, {
            ...existing,
            ...incoming,
            reactions: mergedReactions,
        });
        changed = true;
    }

    if (!changed) return prev;

    const sorted = Array.from(byId.values()).sort((a, b) =>
        compareChatIds(a.id, b.id)
    );
    if (maxCap !== null && sorted.length > maxCap) {
        return sorted.slice(sorted.length - maxCap);
    }
    return sorted;
}

function applyChatDeleted(
    prev: ChatMessageRecord[],
    messageId: string
): ChatMessageRecord[] {
    let changed = false;
    const next: ChatMessageRecord[] = [];
    for (const msg of prev) {
        if (msg.id === messageId) {
            changed = true;
            continue;
        }
        if (msg.replyTo && msg.replyTo.id === messageId && !msg.replyTo.isDeleted) {
            changed = true;
            next.push({
                ...msg,
                replyTo: {
                    ...msg.replyTo,
                    textPreview: '',
                    isDeleted: true,
                },
            });
            continue;
        }
        next.push(msg);
    }
    return changed ? next : prev;
}

function applyReactionCounts(
    prev: ChatMessageRecord[],
    messageId: string,
    reactions: Array<{ emoji: ChatReactionSummary['emoji']; count: number }>
): ChatMessageRecord[] {
    const idx = prev.findIndex((m) => m.id === messageId);
    if (idx === -1) return prev;

    const existing = prev[idx];
    const nextReactions: ChatReactionSummary[] = reactions.map((r) => {
        const prevEntry = existing.reactions?.find((e) => e.emoji === r.emoji);
        return {
            emoji: r.emoji,
            count: r.count,
            reactedByMe: prevEntry?.reactedByMe ?? false,
        };
    });

    const next = [...prev];
    next[idx] = { ...existing, reactions: nextReactions };
    return next;
}

function buildWsUrl(matchId: string, sinceSeq: number): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({ matchId });
    if (sinceSeq > 0) {
        params.set('since', String(sinceSeq));
    }
    return `${protocol}//${window.location.host}/ws?${params.toString()}`;
}

function mergeBallSorted(
    prev: BallRecord[],
    incoming: BallRecord,
    pendingCommentary?: string
): BallRecord[] {
    const commentary = incoming.commentary ?? pendingCommentary ?? null;
    const idx = prev.findIndex((b) => b.seq === incoming.seq);

    if (idx !== -1) {
        const existing = prev[idx];
        const next = [...prev];
        next[idx] = {
            ...existing,
            ...incoming,
            commentary: incoming.commentary ?? existing.commentary ?? pendingCommentary ?? null,
        };
        return next;
    }

    const nextBall: BallRecord = { ...incoming, commentary };
    if (prev.length === 0 || prev[prev.length - 1].seq < incoming.seq) {
        return [...prev, nextBall];
    }

    const next = [...prev, nextBall];
    next.sort((a, b) => a.seq - b.seq);
    return next;
}

export function useMatchStream(
    matchId: string,
    authToken: string | null
): MatchStreamState {
    const [scoreboard, setScoreboard] = useState<MatchScoreboard | null>(null);
    const [balls, setBalls] = useState<BallRecord[]>([]);
    const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
    const [hasMoreChat, setHasMoreChat] = useState(false);
    const [loadingOlderChat, setLoadingOlderChat] = useState(false);
    const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
    const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
    const [summaries, setSummaries] = useState<InningsSummaryRecord[]>([]);
    const [lastSeq, setLastSeq] = useState(0);
    const [connectionStatus, setConnectionStatus] =
        useState<ConnectionStatus>('connecting');
    const [reconnectAttempt, setReconnectAttempt] = useState(0);
    const [caughtUpCount, setCaughtUpCount] = useState(0);
    const [lastOverScored, setLastOverScored] = useState<OverScoredNotice | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [reloadNonce, setReloadNonce] = useState(0);

    const lastSeqRef = useRef(0);
    const activeCycleRef = useRef(0);
    const lastChatIdRef = useRef<string | null>(null);
    const oldestChatIdRef = useRef<string | null>(null);
    const hasLoadedOlderChatRef = useRef(false);
    const loadingOlderChatRef = useRef(false);
    const authTokenRef = useRef<string | null>(authToken);
    const pendingCommentaryRef = useRef<Map<number, string>>(new Map());
    const scoreboardSyncTimerRef = useRef<number | null>(null);

    useEffect(() => {
        authTokenRef.current = authToken;
    }, [authToken]);

    const advanceLastChatId = useCallback((id: string | null) => {
        if (!id) return;
        if (!lastChatIdRef.current || compareChatIds(id, lastChatIdRef.current) > 0) {
            lastChatIdRef.current = id;
        }
    }, []);

    const refreshLeaderboard = useCallback(async () => {
        try {
            const data = await apiRequest<LeaderboardResponse>(
                `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
                { token: authTokenRef.current }
            );
            setLeaderboard(data.leaderboard);
            setMyPredictions(data.myPredictions);
        } catch {
            // Keep last known leaderboard on transient error
        }
    }, [matchId]);

    const refreshChatReactions = useCallback(async () => {
        try {
            const data = await apiRequest<ChatListResponse>(
                `/api/matches/${encodeURIComponent(matchId)}/chat?limit=100`,
                { token: authTokenRef.current }
            );
            const reactionMap = new Map(
                data.messages.map((m) => [m.id, m.reactions ?? []])
            );
            setChatMessages((prev) =>
                prev.map((m) =>
                    reactionMap.has(m.id)
                        ? { ...m, reactions: reactionMap.get(m.id) }
                        : m
                )
            );
        } catch {
            // Ignore transient refresh failure
        }
    }, [matchId]);

    const loadOlderChatMessages = useCallback(async () => {
        const beforeId = oldestChatIdRef.current;
        if (!beforeId || loadingOlderChatRef.current) return;

        loadingOlderChatRef.current = true;
        setLoadingOlderChat(true);
        try {
            const data = await apiRequest<ChatListResponse>(
                `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50&beforeId=${encodeURIComponent(beforeId)}`,
                { token: authTokenRef.current }
            );
            hasLoadedOlderChatRef.current = true;
            setHasMoreChat(Boolean(data.hasMore));
            if (data.oldestId) {
                oldestChatIdRef.current = data.oldestId;
            }
            if (data.messages.length > 0) {
                setChatMessages((prev) =>
                    mergeChatMessages(prev, data.messages, null)
                );
            }
        } catch {
            // Leave existing messages intact on transient failure
        } finally {
            loadingOlderChatRef.current = false;
            setLoadingOlderChat(false);
        }
    }, [matchId]);

    const addLocalPrediction = useCallback((prediction: PredictionRecord) => {
        setMyPredictions((prev) => {
            if (prev.some((p) => p.id === prediction.id)) return prev;
            return [...prev, prediction].sort(
                (a, b) => a.innings - b.innings || a.over - b.over
            );
        });
    }, []);

    const appendLocalChatMessage = useCallback(
        (message: ChatMessageRecord) => {
            advanceLastChatId(message.id);
            if (!oldestChatIdRef.current) {
                oldestChatIdRef.current = message.id;
            }
            setChatMessages((prev) =>
                mergeChatMessages(
                    prev,
                    [message],
                    hasLoadedOlderChatRef.current ? null : MAX_CHAT_MESSAGES
                )
            );
        },
        [advanceLastChatId]
    );

    const removeLocalChatMessage = useCallback((messageId: string) => {
        setChatMessages((prev) => applyChatDeleted(prev, messageId));
    }, []);

    const updateChatMessageReactions = useCallback(
        (messageId: string, reactions: ChatReactionSummary[]) => {
            setChatMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === messageId);
                if (idx === -1) return prev;
                const next = [...prev];
                next[idx] = { ...prev[idx], reactions };
                return next;
            });
        },
        []
    );

    const retry = useCallback(() => {
        setReloadNonce((n) => n + 1);
    }, []);

    // Re-hydrate user-specific predictions & reaction states whenever login/logout occurs
    useEffect(() => {
        if (!loading) {
            void refreshLeaderboard();
            void refreshChatReactions();
        }
    }, [authToken, loading, refreshLeaderboard, refreshChatReactions]);

    useEffect(() => {
        let disposed = false;
        let ws: WebSocket | null = null;
        let reconnectTimer: number | null = null;
        let attempt = 0;
        let hasConnectedOnce = false;

        const controller = new AbortController();

        function clearReconnectTimer() {
            if (reconnectTimer !== null) {
                window.clearTimeout(reconnectTimer);
                reconnectTimer = null;
            }
        }

        function clearScoreboardSyncTimer() {
            if (scoreboardSyncTimerRef.current !== null) {
                window.clearTimeout(scoreboardSyncTimerRef.current);
                scoreboardSyncTimerRef.current = null;
            }
        }

        function scheduleScoreboardRefresh(delayMs = 250) {
            clearScoreboardSyncTimer();
            scoreboardSyncTimerRef.current = window.setTimeout(async () => {
                if (disposed) return;
                try {
                    const fresh = await apiRequest<MatchScoreboard>(
                        `/api/matches/${encodeURIComponent(matchId)}`
                    );
                    if (disposed) return;
                    activeCycleRef.current = fresh.match.cycleNumber;
                    setScoreboard(fresh);
                    if (fresh.inningsSummaries) {
                        setSummaries(fresh.inningsSummaries);
                    }
                } catch {
                    // Next live ball frame will also carry a fresh scoreboard
                }
            }, delayMs);
        }

        async function catchUpChat() {
            // Merge missed chat messages without overwriting loaded history or racing live WS frames
            let cursor = lastChatIdRef.current;
            const maxPages = 3;

            try {
                if (!cursor) {
                    const res = await apiRequest<ChatListResponse>(
                        `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`,
                        { token: authTokenRef.current }
                    );
                    if (disposed) return;
                    if (res.newestId) advanceLastChatId(res.newestId);
                    if (res.oldestId && !oldestChatIdRef.current) {
                        oldestChatIdRef.current = res.oldestId;
                    }
                    setHasMoreChat((prev) => prev || Boolean(res.hasMore));
                    if (res.messages.length > 0) {
                        setChatMessages((prev) =>
                            mergeChatMessages(
                                prev,
                                res.messages,
                                hasLoadedOlderChatRef.current ? null : MAX_CHAT_MESSAGES
                            )
                        );
                    }
                    return;
                }

                let afterCursor: string = cursor;
                for (let page = 0; page < maxPages; page++) {
                    if (disposed) return;
                    const res: ChatListResponse = await apiRequest<ChatListResponse>(
                        `/api/matches/${encodeURIComponent(matchId)}/chat?limit=100&afterId=${encodeURIComponent(afterCursor)}`,
                        { token: authTokenRef.current }
                    );
                    if (disposed) return;
                    if (res.messages.length > 0) {
                        setChatMessages((prev) =>
                            mergeChatMessages(
                                prev,
                                res.messages,
                                hasLoadedOlderChatRef.current ? null : MAX_CHAT_MESSAGES
                            )
                        );
                        if (res.newestId) {
                            advanceLastChatId(res.newestId);
                            afterCursor = res.newestId;
                        }
                    }
                    if (!res.hasMore || !res.newestId) break;
                }
            } catch {
                // Keep existing messages on transient error
            }
        }

        function handleServerEvent(event: WsServerEvent, isReconnectSession: boolean) {
            if (disposed) return;

            switch (event.type) {
                case 'ball': {
                    const prevSeq = lastSeqRef.current;
                    const isNewSeq = event.seq > prevSeq;
                    if (isNewSeq) {
                        lastSeqRef.current = event.seq;
                        setLastSeq(event.seq);
                    }

                    // Track balls delivered via server Phase-2 catch-up (no attached scoreboard)
                    if (isReconnectSession && !event.scoreboard && isNewSeq) {
                        setCaughtUpCount((c) => c + 1);
                    }

                    const cycleAdvanced =
                        activeCycleRef.current > 0 &&
                        event.cycleNumber > activeCycleRef.current;

                    if (cycleAdvanced) {
                        activeCycleRef.current = event.cycleNumber;
                        pendingCommentaryRef.current.clear();
                        setSummaries([]);
                        setLeaderboard([]);
                        setMyPredictions([]);
                        setLastOverScored(null);
                    } else if (activeCycleRef.current === 0) {
                        activeCycleRef.current = event.cycleNumber;
                    }

                    const pendingComm = pendingCommentaryRef.current.get(event.seq);
                    if (pendingComm) {
                        pendingCommentaryRef.current.delete(event.seq);
                    }

                    setBalls((prev) =>
                        cycleAdvanced
                            ? [{ ...event.ball, commentary: event.ball.commentary ?? pendingComm ?? null }]
                            : mergeBallSorted(prev, event.ball, pendingComm)
                    );

                    if (event.scoreboard) {
                        clearScoreboardSyncTimer();
                        setScoreboard(event.scoreboard);
                    } else {
                        scheduleScoreboardRefresh(250);
                    }
                    break;
                }

                case 'commentary': {
                    setBalls((prev) => {
                        const idx = prev.findIndex((b) => b.seq === event.seq);
                        if (idx === -1) {
                            pendingCommentaryRef.current.set(event.seq, event.commentary);
                            return prev;
                        }
                        const next = [...prev];
                        next[idx] = { ...next[idx], commentary: event.commentary };
                        return next;
                    });
                    break;
                }

                case 'chat': {
                    advanceLastChatId(event.message.id);
                    if (!oldestChatIdRef.current) {
                        oldestChatIdRef.current = event.message.id;
                    }
                    setChatMessages((prev) =>
                        mergeChatMessages(
                            prev,
                            [event.message],
                            hasLoadedOlderChatRef.current ? null : MAX_CHAT_MESSAGES
                        )
                    );
                    break;
                }

                case 'chat_deleted': {
                    setChatMessages((prev) => applyChatDeleted(prev, event.messageId));
                    break;
                }

                case 'chat_reaction': {
                    setChatMessages((prev) =>
                        applyReactionCounts(prev, event.messageId, event.reactions)
                    );
                    break;
                }

                case 'leaderboard': {
                    if (event.leaderboard) {
                        setLeaderboard(event.leaderboard);
                    }
                    if (event.actualBucket !== undefined && event.runsInOver !== undefined) {
                        setLastOverScored({
                            innings: event.innings,
                            overNumber: event.overNumber,
                            runsInOver: event.runsInOver,
                            actualBucket: event.actualBucket,
                            scoredCount: event.scoredCount ?? 0,
                            receivedAt: Date.now(),
                        });
                    }
                    if (authTokenRef.current) {
                        void refreshLeaderboard();
                    }
                    break;
                }

                case 'innings_summary': {
                    setSummaries((prev) => {
                        const entry: InningsSummaryRecord = {
                            id: `${event.cycleNumber}-${event.innings}`,
                            matchId: event.matchId,
                            cycleNumber: event.cycleNumber,
                            innings: event.innings,
                            summary: event.summary,
                            highlights: event.highlights,
                            createdAt: new Date().toISOString(),
                        };
                        const filtered = prev.filter(
                            (s) =>
                                !(
                                    s.cycleNumber === event.cycleNumber &&
                                    s.innings === event.innings
                                )
                        );
                        return [...filtered, entry].sort((a, b) => a.innings - b.innings);
                    });
                    break;
                }

                case 'match_reset': {
                    activeCycleRef.current = event.newCycle;
                    pendingCommentaryRef.current.clear();
                    setBalls([]);
                    setSummaries([]);
                    setLeaderboard([]);
                    setMyPredictions([]);
                    setLastOverScored(null);
                    scheduleScoreboardRefresh(100);
                    break;
                }
            }
        }

        function connectWebSocket() {
            if (disposed) return;

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                setConnectionStatus('offline');
                return;
            }

            clearReconnectTimer();

            const isReconnect = hasConnectedOnce;
            setConnectionStatus(isReconnect ? 'reconnecting' : 'connecting');

            const wsUrl = buildWsUrl(matchId, lastSeqRef.current);
            const socket = new WebSocket(wsUrl);
            ws = socket;

            socket.onopen = () => {
                if (disposed || ws !== socket) {
                    socket.close();
                    return;
                }
                attempt = 0;
                setReconnectAttempt(0);
                setConnectionStatus('live');
                // Close both HTTP->WS initial gap and disconnect gaps losslessly via afterId merge
                void catchUpChat();
                if (isReconnect) {
                    setCaughtUpCount(0);
                    void refreshLeaderboard();
                }
                hasConnectedOnce = true;
            };

            socket.onmessage = (msgEvent) => {
                if (disposed || ws !== socket) return;
                try {
                    const parsed = JSON.parse(String(msgEvent.data)) as WsServerEvent;
                    handleServerEvent(parsed, isReconnect);
                } catch {
                    // Ignore malformed frame
                }
            };

            socket.onerror = () => {
                // Browser always fires onclose right after onerror; reconnect handled there
            };

            socket.onclose = () => {
                if (disposed || ws !== socket) return;
                ws = null;

                if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                    setConnectionStatus('offline');
                    return;
                }

                attempt += 1;
                setReconnectAttempt(attempt);
                setConnectionStatus('reconnecting');

                const jitter = Math.floor(Math.random() * 400);
                const delayMs = Math.min(
                    MAX_BACKOFF_MS,
                    BASE_BACKOFF_MS * Math.pow(2, attempt - 1) + jitter
                );

                reconnectTimer = window.setTimeout(() => {
                    connectWebSocket();
                }, delayMs);
            };
        }

        function handleOnline() {
            if (disposed) return;
            attempt = 0;
            setReconnectAttempt(0);
            if (!ws || ws.readyState === WebSocket.CLOSED) {
                connectWebSocket();
            }
        }

        function handleOffline() {
            if (disposed) return;
            clearReconnectTimer();
            setConnectionStatus('offline');
            if (ws) {
                const active = ws;
                ws = null;
                active.close();
            }
        }

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        async function hydrateAndConnect() {
            setLoading(true);
            setError(null);
            hasLoadedOlderChatRef.current = false;
            lastChatIdRef.current = null;
            oldestChatIdRef.current = null;
            setConnectionStatus(
                typeof navigator !== 'undefined' && navigator.onLine === false
                    ? 'offline'
                    : 'connecting'
            );

            try {
                const [boardData, ballsData, lbData, chatData] = await Promise.all([
                    apiRequest<MatchScoreboard>(
                        `/api/matches/${encodeURIComponent(matchId)}`,
                        { signal: controller.signal }
                    ),
                    apiRequest<{ balls: BallRecord[] }>(
                        `/api/matches/${encodeURIComponent(matchId)}/balls?since=0`,
                        { signal: controller.signal }
                    ),
                    apiRequest<LeaderboardResponse>(
                        `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
                        { token: authTokenRef.current, signal: controller.signal }
                    ),
                    apiRequest<ChatListResponse>(
                        `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`,
                        { token: authTokenRef.current, signal: controller.signal }
                    ),
                ]);

                if (disposed) return;

                const maxBallSeq = ballsData.balls.reduce(
                    (max, b) => (b.seq > max ? b.seq : max),
                    0
                );
                const initialSeq = Math.max(boardData.match.lastSeq, maxBallSeq);

                lastSeqRef.current = initialSeq;
                activeCycleRef.current = boardData.match.cycleNumber;
                lastChatIdRef.current = chatData.newestId;
                oldestChatIdRef.current = chatData.oldestId;

                setScoreboard(boardData);
                setBalls(ballsData.balls);
                setLeaderboard(lbData.leaderboard);
                setMyPredictions(lbData.myPredictions);
                setChatMessages(chatData.messages);
                setHasMoreChat(Boolean(chatData.hasMore));
                setSummaries(boardData.inningsSummaries ?? []);
                setLastSeq(initialSeq);
                setLoading(false);

                connectWebSocket();
            } catch (err) {
                if (disposed) return;
                setLoading(false);
                setError(
                    err instanceof Error
                        ? err.message
                        : 'Unable to connect to the live match centre.'
                );
                setConnectionStatus(
                    typeof navigator !== 'undefined' && navigator.onLine === false
                        ? 'offline'
                        : 'reconnecting'
                );
            }
        }

        void hydrateAndConnect();

        return () => {
            disposed = true;
            controller.abort();
            clearReconnectTimer();
            clearScoreboardSyncTimer();
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            if (ws) {
                const active = ws;
                ws = null;
                active.close();
            }
        };
    }, [matchId, reloadNonce, refreshLeaderboard, advanceLastChatId]);

    return {
        scoreboard,
        balls,
        chatMessages,
        hasMoreChat,
        loadingOlderChat,
        leaderboard,
        myPredictions,
        summaries,
        lastSeq,
        connectionStatus,
        reconnectAttempt,
        caughtUpCount,
        lastOverScored,
        loading,
        error,
        retry,
        refreshLeaderboard,
        loadOlderChatMessages,
        addLocalPrediction,
        appendLocalChatMessage,
        removeLocalChatMessage,
        updateChatMessageReactions,
    };
}
