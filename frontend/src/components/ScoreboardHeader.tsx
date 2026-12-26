import { useState } from 'react';
import { Flame, Loader2, Trophy, Zap } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
    AuthUser,
    BallRecord,
    MatchScoreboard,
    RecentBallChip,
} from '../types/api';

interface ScoreboardHeaderProps {
    scoreboard: MatchScoreboard;
    latestBall: BallRecord | null;
    lastSeq: number;
    caughtUpCount: number;
    user: AuthUser | null;
}

function chipClasses(chip: RecentBallChip): string {
    if (chip.isWicket) {
        return 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/50 font-bold';
    }
    if (chip.label === '6') {
        return 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/60 font-bold';
    }
    if (chip.label === '4') {
        return 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/60 font-bold';
    }
    if (chip.extraType === 'wide' || chip.extraType === 'noball') {
        return 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40 font-semibold';
    }
    if (chip.runsTotal === 0) {
        return 'bg-slate-800/90 text-slate-400 ring-1 ring-slate-700/80';
    }
    return 'bg-slate-800 text-slate-100 ring-1 ring-slate-600/80 font-medium';
}

function describeBallForScreenReader(
    board: MatchScoreboard,
    ball: BallRecord | null
): string {
    if (!ball) {
        return `${board.activeInnings.battingTeam} ${board.activeInnings.runs} for ${board.activeInnings.wickets} in ${board.activeInnings.overs} overs.`;
    }
    const outcome = ball.isWicket
        ? `Wicket, ${ball.dismissedBatter ?? ball.striker} out ${ball.wicketType ?? ''}`
        : ball.extraType
            ? `${ball.runsTotal} runs, ${ball.extraType}`
            : `${ball.runsBatter} run${ball.runsBatter === 1 ? '' : 's'}`;

    return `Over ${ball.overNumber - 1}.${ball.ballInOver}, ${ball.bowler} to ${ball.striker}: ${outcome}. Score ${board.activeInnings.battingTeam} ${board.activeInnings.runs} for ${board.activeInnings.wickets} in ${board.activeInnings.overs} overs.`;
}

export function ScoreboardHeader({
    scoreboard,
    latestBall,
    lastSeq,
    caughtUpCount,
    user,
}: ScoreboardHeaderProps) {
    const [simulating, setSimulating] = useState(false);
    const [simError, setSimError] = useState<string | null>(null);

    const { match, activeInnings, innings1 } = scoreboard;

    const strikerStats = activeInnings.striker
        ? activeInnings.batters.find((b) => b.name === activeInnings.striker)
        : undefined;
    const nonStrikerStats = activeInnings.nonStriker
        ? activeInnings.batters.find((b) => b.name === activeInnings.nonStriker)
        : undefined;
    const bowlerStats = activeInnings.bowler
        ? activeInnings.bowlers.find((b) => b.name === activeInnings.bowler)
        : undefined;

    async function triggerAdminBall(payload: Record<string, unknown>) {
        setSimulating(true);
        setSimError(null);
        try {
            await apiRequest(`/api/matches/${encodeURIComponent(match.id)}/simulate`, {
                method: 'POST',
                body: payload,
            });
        } catch (err) {
            setSimError(err instanceof Error ? err.message : 'Simulation failed');
        } finally {
            setSimulating(false);
        }
    }

    return (
        <section
            aria-label="Live match scoreboard"
            className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 p-4 shadow-xl sm:p-5"
        >
            {/* Screen-reader polite update region */}
            <p className="sr-only" aria-live="polite" aria-atomic="true">
                {describeBallForScreenReader(scoreboard, latestBall)}
            </p>

            {/* Top metadata row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider ${match.status === 'completed'
                            ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                            : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                            }`}
                    >
                        {match.status === 'completed' ? 'Result' : `Innings ${match.currentInnings}`}
                    </span>
                    <h2 className="text-xs font-semibold text-slate-300 sm:text-sm">
                        {match.title}
                    </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span className="font-mono">
                        C{match.cycleNumber} • #{lastSeq}
                    </span>
                    {caughtUpCount > 0 && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                            Caught up +{caughtUpCount}
                        </span>
                    )}
                </div>
            </div>

            {/* Main score + chase equation */}
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="text-base font-bold text-slate-200 sm:text-lg">
                            {activeInnings.battingTeam}
                        </span>
                        <span className="text-4xl font-black tracking-tight text-white sm:text-5xl">
                            {activeInnings.runs}/{activeInnings.wickets}
                        </span>
                        <span className="text-base font-semibold text-slate-400 sm:text-lg">
                            ({activeInnings.overs} / {match.oversLimit} ov)
                        </span>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                        <span>
                            CRR:{' '}
                            <strong className="font-semibold text-slate-200">
                                {activeInnings.runRate.toFixed(2)}
                            </strong>
                        </span>
                        {scoreboard.requiredRunRate !== null && match.status === 'live' && (
                            <span>
                                RRR:{' '}
                                <strong className="font-semibold text-amber-300">
                                    {scoreboard.requiredRunRate.toFixed(2)}
                                </strong>
                            </span>
                        )}
                        {match.currentInnings === 2 && (
                            <span>
                                {innings1.battingTeam}:{' '}
                                <strong className="text-slate-300">
                                    {innings1.runs}/{innings1.wickets} ({innings1.overs})
                                </strong>
                            </span>
                        )}
                    </div>
                </div>

                {/* Status / Chase banner */}
                {match.resultText ? (
                    <div className="inline-flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-200">
                        <Trophy className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                        <span>{match.resultText}</span>
                    </div>
                ) : match.currentInnings === 2 &&
                    scoreboard.targetRuns !== null &&
                    scoreboard.requiredRuns !== null &&
                    scoreboard.remainingBalls !== null ? (
                    <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-200">
                        <Flame className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        <span>
                            Need <strong className="text-white">{scoreboard.requiredRuns}</strong> off{' '}
                            <strong className="text-white">{scoreboard.remainingBalls}</strong> balls
                            (Target {scoreboard.targetRuns})
                        </span>
                    </div>
                ) : null}
            </div>

            {/* Batter & Bowler mini-strip */}
            {(strikerStats || bowlerStats) && (
                <div className="mt-4 grid gap-2 border-t border-slate-800/80 pt-3 sm:grid-cols-2">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                        {strikerStats && (
                            <span className="text-slate-200">
                                <strong className="font-semibold text-emerald-300">
                                    {strikerStats.name}*
                                </strong>{' '}
                                <span className="font-mono text-white">
                                    {strikerStats.runs}({strikerStats.balls})
                                </span>
                            </span>
                        )}
                        {nonStrikerStats && (
                            <span className="text-slate-400">
                                {nonStrikerStats.name}{' '}
                                <span className="font-mono text-slate-300">
                                    {nonStrikerStats.runs}({nonStrikerStats.balls})
                                </span>
                            </span>
                        )}
                    </div>

                    {bowlerStats && (
                        <div className="text-xs text-slate-400 sm:text-right">
                            Bowling:{' '}
                            <strong className="font-semibold text-slate-200">
                                {bowlerStats.name}
                            </strong>{' '}
                            <span className="font-mono text-slate-300">
                                {bowlerStats.wickets}/{bowlerStats.runsConceded} ({bowlerStats.overs})
                            </span>
                        </div>
                    )}
                </div>
            )}

            {/* Recent 12 balls strip */}
            <div className="mt-3.5 flex items-center gap-2 overflow-x-auto pb-1">
                <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Recent
                </span>
                {activeInnings.recentBalls.length === 0 ? (
                    <span className="text-xs italic text-slate-500">
                        Waiting for first delivery…
                    </span>
                ) : (
                    <div className="flex items-center gap-1.5" role="list" aria-label="Recent deliveries">
                        {activeInnings.recentBalls.map((chip) => (
                            <span
                                key={chip.seq}
                                role="listitem"
                                title={`Over ${chip.overNumber - 1}.${chip.ballInOver}`}
                                className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-2 font-mono text-xs ${chipClasses(
                                    chip
                                )}`}
                            >
                                {chip.label}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            {/* Admin quick-simulation bar (rendered only for admin role) */}
            {user?.role === 'admin' && (
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-amber-950/20 px-3 py-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                        <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                        Admin Simulate
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {[
                            { label: 'Next Replay', payload: {} },
                            { label: '+4', payload: { runs: 4 } },
                            { label: '+6', payload: { runs: 6 } },
                            { label: 'Wicket', payload: { runs: 0, wicket: true, wicketType: 'bowled' } },
                        ].map((action) => (
                            <button
                                key={action.label}
                                type="button"
                                disabled={simulating}
                                onClick={() => void triggerAdminBall(action.payload)}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
                            >
                                {simulating && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                                {action.label}
                            </button>
                        ))}
                    </div>
                    {simError && (
                        <p className="w-full text-xs text-rose-300" role="alert">
                            {simError}
                        </p>
                    )}
                </div>
            )}
        </section>
    );
}