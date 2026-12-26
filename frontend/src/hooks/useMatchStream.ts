import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import type {
    BallRecord,
    ChatMessageRecord,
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
    addLocalPrediction: (prediction: PredictionRecord) => void;
    appendLocalChatMessage: (message: ChatMessageRecord) => void;
}

const MAX_CHAT_MESSAGES = 150;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 10_000;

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

function mergeChatMessage(
    prev: ChatMessageRecord[],
    incoming: ChatMessageRecord
): ChatMessageRecord[] {
    if (prev.some((m) => m.id === incoming.id)) {
        return prev;
    }
    const next = [...prev, incoming];
    return next.length > MAX_CHAT_MESSAGES
        ? next.slice(next.length - MAX_CHAT_MESSAGES)
        : next;
}

export function useMatchStream(
    matchId: string,
    authToken: string | null
): MatchStreamState {
    const [scoreboard, setScoreboard] = useState<MatchScoreboard | null>(null);
    const [balls, setBalls] = useState<BallRecord[]>([]);
    const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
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
    const authTokenRef = useRef<string | null>(authToken);
    const pendingCommentaryRef = useRef<Map<number, string>>(new Map());
    const scoreboardSyncTimerRef = useRef<number | null>(null);

    authTokenRef.current = authToken;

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

    const addLocalPrediction = useCallback((prediction: PredictionRecord) => {
        setMyPredictions((prev) => {
            if (prev.some((p) => p.id === prediction.id)) return prev;
            return [...prev, prediction].sort(
                (a, b) => a.innings - b.innings || a.over - b.over
            );
        });
    }, []);

    const appendLocalChatMessage = useCallback((message: ChatMessageRecord) => {
        setChatMessages((prev) => mergeChatMessage(prev, message));
    }, []);

    const retry = useCallback(() => {
        setReloadNonce((n) => n + 1);
    }, []);

    // Re-hydrate user-specific predictions whenever login/logout occurs
    useEffect(() => {
        if (!loading) {
            void refreshLeaderboard();
        }
    }, [authToken, loading, refreshLeaderboard]);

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
                        // Caught-up historical ball: debounce a single REST scoreboard sync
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
                    setChatMessages((prev) => mergeChatMessage(prev, event.message));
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
                    // Refresh user's own scored prediction badges if signed in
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
                if (isReconnect) {
                    setCaughtUpCount(0);
                    // Also refresh chat & leaderboard missed during disconnect
                    void refreshLeaderboard();
                    void apiRequest<{ messages: ChatMessageRecord[] }>(
                        `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`
                    )
                        .then((res) => {
                            if (!disposed) {
                                setChatMessages(res.messages);
                            }
                        })
                        .catch(() => undefined);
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
                    apiRequest<{ messages: ChatMessageRecord[] }>(
                        `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`,
                        { signal: controller.signal }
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

                setScoreboard(boardData);
                setBalls(ballsData.balls);
                setLeaderboard(lbData.leaderboard);
                setMyPredictions(lbData.myPredictions);
                setChatMessages(chatData.messages);
                setSummaries(boardData.inningsSummaries ?? []);
                setLastSeq(initialSeq);
                setLoading(false);

                // Connect immediately with ?since=initialSeq so no ball is lost between HTTP and WS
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
    }, [matchId, reloadNonce, refreshLeaderboard]);

    return {
        scoreboard,
        balls,
        chatMessages,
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
        addLocalPrediction,
        appendLocalChatMessage,
    };
}