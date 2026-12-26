import { useState } from 'react';
import {
    AlertCircle,
    Award,
    CheckCircle2,
    Loader2,
    Lock,
    LogIn,
    Trophy,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { OverScoredNotice } from '../hooks/useMatchStream';
import { ApiError, apiRequest } from '../lib/api';
import type {
    LeaderboardEntry,
    MatchScoreboard,
    PredictionBucket,
    PredictionRecord,
} from '../types/api';

interface PredictionsPanelProps {
    matchId: string;
    scoreboard: MatchScoreboard;
    leaderboard: LeaderboardEntry[];
    myPredictions: PredictionRecord[];
    lastOverScored: OverScoredNotice | null;
    onPredictionCreated: (prediction: PredictionRecord) => void;
}

const BUCKET_OPTIONS: Array<{
    value: PredictionBucket;
    label: string;
    hint: string;
}> = [
        { value: '0-5', label: '0–5 Runs', hint: 'Tight over / wicket' },
        { value: '6-10', label: '6–10 Runs', hint: 'Steady rotation' },
        { value: '11+', label: '11+ Runs', hint: 'Big boundaries' },
    ];

export function PredictionsPanel({
    matchId,
    scoreboard,
    leaderboard,
    myPredictions,
    lastOverScored,
    onPredictionCreated,
}: PredictionsPanelProps) {
    const { user, isAuthenticated, openAuthModal } = useAuth();
    const [submittingBucket, setSubmittingBucket] =
        useState<PredictionBucket | null>(null);
    const [error, setError] = useState<string | null>(null);

    const nextOver = scoreboard.nextPredictableOver;
    const existingPick = nextOver
        ? myPredictions.find(
            (p) => p.innings === nextOver.innings && p.over === nextOver.over
        )
        : undefined;

    async function submitPrediction(bucket: PredictionBucket) {
        if (!nextOver) return;
        if (!isAuthenticated) {
            openAuthModal('login');
            return;
        }

        setSubmittingBucket(bucket);
        setError(null);
        try {
            const res = await apiRequest<{ prediction: PredictionRecord }>(
                `/api/matches/${encodeURIComponent(matchId)}/predictions`,
                {
                    method: 'POST',
                    body: {
                        innings: nextOver.innings,
                        over: nextOver.over,
                        bucket,
                    },
                }
            );
            onPredictionCreated(res.prediction);
        } catch (err) {
            if (err instanceof ApiError) {
                setError(err.message);
            } else {
                setError('Could not save your prediction. Please try again.');
            }
        } finally {
            setSubmittingBucket(null);
        }
    }

    return (
        <div className="space-y-4">
            {/* Prediction Card */}
            <section
                aria-label="Over runs prediction"
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg"
            >
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h3 className="text-sm font-bold text-white">Predict the Next Over</h3>
                        <p className="mt-0.5 text-xs text-slate-400">
                            Exact bucket: <strong className="text-emerald-300">+10 pts</strong> •
                            Adjacent: <strong className="text-sky-300">+3 pts</strong>
                        </p>
                    </div>

                    {nextOver ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                            Inn {nextOver.innings} • Over {nextOver.over}
                        </span>
                    ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-400">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            Closed
                        </span>
                    )}
                </div>

                {/* Live over-scored notification banner */}
                {lastOverScored && (
                    <div
                        role="status"
                        aria-live="polite"
                        className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-950/35 px-3 py-2 text-xs text-emerald-200"
                    >
                        <Award className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        <span>
                            Inn {lastOverScored.innings} Over {lastOverScored.overNumber} finished with{' '}
                            <strong className="text-white">{lastOverScored.runsInOver} runs</strong>{' '}
                            (bucket <strong className="text-emerald-300">{lastOverScored.actualBucket}</strong>
                            ). Leaderboard updated!
                        </span>
                    </div>
                )}

                {error && (
                    <div
                        role="alert"
                        className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                    >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                {!nextOver ? (
                    <div className="mt-4 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 p-4 text-center text-xs text-slate-400">
                        No upcoming over open right now. Predictions reopen automatically on the next
                        match cycle.
                    </div>
                ) : existingPick ? (
                    <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-3">
                        <div className="flex items-center gap-2.5">
                            <CheckCircle2
                                className="h-5 w-5 shrink-0 text-emerald-400"
                                aria-hidden="true"
                            />
                            <div>
                                <p className="text-xs font-bold text-white">
                                    Pick locked for Inn {existingPick.innings} Over {existingPick.over}:{' '}
                                    <span className="text-emerald-300">{existingPick.bucket} runs</span>
                                </p>
                                <p className="text-[11px] text-emerald-200/80">
                                    Points score automatically when the over finishes.
                                </p>
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="mt-4">
                        <div className="grid grid-cols-3 gap-2">
                            {BUCKET_OPTIONS.map((opt) => {
                                const isBusy = submittingBucket === opt.value;
                                return (
                                    <button
                                        key={opt.value}
                                        type="button"
                                        disabled={submittingBucket !== null}
                                        onClick={() => void submitPrediction(opt.value)}
                                        className="flex flex-col items-center justify-center rounded-xl border border-slate-700/80 bg-slate-950/80 px-2 py-3 text-center transition hover:border-emerald-400/60 hover:bg-emerald-500/10 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                        {isBusy ? (
                                            <Loader2
                                                className="h-4 w-4 animate-spin text-emerald-400"
                                                aria-hidden="true"
                                            />
                                        ) : (
                                            <span className="text-sm font-bold text-white">{opt.label}</span>
                                        )}
                                        <span className="mt-0.5 text-[10px] text-slate-400">{opt.hint}</span>
                                    </button>
                                );
                            })}
                        </div>

                        {!isAuthenticated && (
                            <button
                                type="button"
                                onClick={() => openAuthModal('login')}
                                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 py-2 text-xs font-medium text-emerald-300 hover:bg-slate-800"
                            >
                                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                                Sign in to lock in your prediction
                            </button>
                        )}

                        <p className="mt-2 text-[11px] text-slate-500">
                            Locks automatically the instant ball 1 of Over {nextOver.over} is bowled.
                        </p>
                    </div>
                )}

                {/* Current user's predictions in this cycle */}
                {myPredictions.length > 0 && (
                    <div className="mt-4 border-t border-slate-800/80 pt-3">
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Your Predictions This Match
                        </h4>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                            {[...myPredictions].reverse().slice(0, 8).map((pred) => {
                                const badgeStyle =
                                    pred.pointsAwarded === 10
                                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                                        : pred.pointsAwarded === 3
                                            ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                                            : pred.pointsAwarded === 0
                                                ? 'border-slate-700 bg-slate-900 text-slate-400'
                                                : 'border-amber-500/30 bg-amber-500/10 text-amber-200';

                                return (
                                    <span
                                        key={pred.id}
                                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium ${badgeStyle}`}
                                    >
                                        <span>
                                            I{pred.innings}·Ov{pred.over}: <strong>{pred.bucket}</strong>
                                        </span>
                                        <span className="font-mono font-bold">
                                            {pred.pointsAwarded === null
                                                ? 'Pending'
                                                : `+${pred.pointsAwarded}`}
                                        </span>
                                    </span>
                                );
                            })}
                        </div>
                    </div>
                )}
            </section>

            {/* Live Leaderboard Card */}
            <section
                aria-label="Live prediction leaderboard"
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg"
            >
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-white">Live Leaderboard</h3>
                    </div>
                    <span className="text-xs text-slate-400">
                        {leaderboard.length} fan{leaderboard.length === 1 ? '' : 's'}
                    </span>
                </div>

                {leaderboard.length === 0 ? (
                    <div className="mt-3 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 py-7 text-center">
                        <p className="text-xs font-semibold text-slate-300">
                            No predictions on the board yet
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500">
                            Pick a runs bucket above to claim #1 for this match cycle.
                        </p>
                    </div>
                ) : (
                    <ol className="mt-3 divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-950/60">
                        {leaderboard.slice(0, 15).map((entry) => {
                            const isMe = user?.id === entry.userId;
                            return (
                                <li
                                    key={entry.userId}
                                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs ${isMe ? 'bg-emerald-500/10' : ''
                                        }`}
                                >
                                    <div className="flex min-w-0 items-center gap-2.5">
                                        <span
                                            className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${entry.rank === 1
                                                ? 'bg-amber-400 text-slate-950'
                                                : entry.rank === 2
                                                    ? 'bg-slate-300 text-slate-950'
                                                    : entry.rank === 3
                                                        ? 'bg-amber-700 text-amber-100'
                                                        : 'bg-slate-800 text-slate-400'
                                                }`}
                                        >
                                            {entry.rank}
                                        </span>
                                        <div className="min-w-0">
                                            <p className="truncate font-semibold text-slate-100">
                                                {entry.name}
                                                {isMe && (
                                                    <span className="ml-1.5 text-[10px] font-bold text-emerald-400">
                                                        (You)
                                                    </span>
                                                )}
                                            </p>
                                            <p className="text-[11px] text-slate-400">
                                                {entry.exactCalls} exact • {entry.adjacentCalls} close •{' '}
                                                {entry.scoredPredictions}/{entry.totalPredictions} scored
                                            </p>
                                        </div>
                                    </div>

                                    <span className="shrink-0 font-mono text-sm font-black text-emerald-300">
                                        {entry.points} <span className="text-[10px] font-normal text-slate-400">pts</span>
                                    </span>
                                </li>
                            );
                        })}
                    </ol>
                )}
            </section>
        </div>
    );
}