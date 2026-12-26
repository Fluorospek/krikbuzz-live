import { useEffect, useState } from 'react';
import { ClipboardList, Radio, Sparkles } from 'lucide-react';
import type {
    BallRecord,
    InningsScoreboard,
    InningsSummaryRecord,
    MatchScoreboard,
} from '../types/api';

interface CommentaryScorecardPanelProps {
    scoreboard: MatchScoreboard;
    balls: BallRecord[];
    summaries: InningsSummaryRecord[];
}

function outcomeBadge(ball: BallRecord): { label: string; className: string } {
    if (ball.isWicket) {
        return {
            label: 'W',
            className: 'bg-rose-500 text-white font-black',
        };
    }
    if (ball.runsBatter === 6) {
        return {
            label: '6',
            className: 'bg-emerald-500 text-slate-950 font-black',
        };
    }
    if (ball.runsBatter === 4) {
        return {
            label: '4',
            className: 'bg-sky-400 text-slate-950 font-black',
        };
    }
    if (ball.extraType === 'wide') {
        return {
            label: ball.runsTotal === 1 ? 'Wd' : `${ball.runsTotal}wd`,
            className: 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50 font-bold',
        };
    }
    if (ball.extraType === 'noball') {
        return {
            label: ball.runsTotal === 1 ? 'Nb' : `${ball.runsTotal}nb`,
            className: 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50 font-bold',
        };
    }
    if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
        return {
            label: `${ball.runsTotal}${ball.extraType === 'bye' ? 'b' : 'lb'}`,
            className: 'bg-slate-700 text-slate-200 font-semibold',
        };
    }
    if (ball.runsTotal === 0) {
        return {
            label: '•',
            className: 'bg-slate-800 text-slate-400 font-bold',
        };
    }
    return {
        label: String(ball.runsTotal),
        className: 'bg-slate-800 text-white font-bold ring-1 ring-slate-700',
    };
}

function InningsScorecardTables({ innings }: { innings: InningsScoreboard }) {
    return (
        <div className="space-y-5">
            {/* Batting Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
                <table className="w-full min-w-[460px] text-left text-xs">
                    <thead className="border-b border-slate-800 bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
                        <tr>
                            <th scope="col" className="px-3.5 py-2.5">
                                Batter
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right">
                                R
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right">
                                B
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right">
                                4s
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right">
                                6s
                            </th>
                            <th scope="col" className="px-3.5 py-2.5 text-right">
                                SR
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                        {innings.batters.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="px-3.5 py-6 text-center text-slate-500">
                                    No batting data recorded yet for this innings.
                                </td>
                            </tr>
                        ) : (
                            innings.batters.map((batter) => {
                                const onStrike = !batter.isOut && innings.striker === batter.name;
                                return (
                                    <tr key={batter.name} className="hover:bg-slate-900/50">
                                        <td className="px-3.5 py-2.5">
                                            <div className="font-semibold text-slate-100">
                                                {batter.name}
                                                {onStrike && (
                                                    <span className="ml-1 text-emerald-400" aria-label="on strike">
                                                        *
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-[11px] text-slate-400">
                                                {batter.isOut ? batter.dismissal ?? 'out' : 'not out'}
                                            </div>
                                        </td>
                                        <td className="px-2.5 py-2.5 text-right font-mono font-bold text-white">
                                            {batter.runs}
                                        </td>
                                        <td className="px-2.5 py-2.5 text-right font-mono text-slate-300">
                                            {batter.balls}
                                        </td>
                                        <td className="px-2.5 py-2.5 text-right font-mono text-slate-300">
                                            {batter.fours}
                                        </td>
                                        <td className="px-2.5 py-2.5 text-right font-mono text-slate-300">
                                            {batter.sixes}
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right font-mono text-slate-400">
                                            {batter.strikeRate.toFixed(1)}
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                    <tfoot className="border-t border-slate-800 bg-slate-900/60 text-xs">
                        <tr>
                            <td colSpan={6} className="px-3.5 py-2 text-slate-300">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span>
                                        Extras: <strong className="text-white">{innings.extras.total}</strong>{' '}
                                        <span className="text-slate-400">
                                            (wd {innings.extras.wides}, nb {innings.extras.noballs}, b{' '}
                                            {innings.extras.byes}, lb {innings.extras.legbyes})
                                        </span>
                                    </span>
                                    <span className="font-semibold text-white">
                                        Total: {innings.runs}/{innings.wickets} ({innings.overs} ov, RR{' '}
                                        {innings.runRate.toFixed(2)})
                                    </span>
                                </div>
                            </td>
                        </tr>
                    </tfoot>
                </table>
            </div>

            {/* Fall of Wickets */}
            {innings.fallOfWickets.length > 0 && (
                <div>
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Fall of Wickets
                    </h4>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                        {innings.fallOfWickets.map((fow) => (
                            <span
                                key={`${fow.wicketNumber}-${fow.batter}`}
                                className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-[11px] text-slate-300"
                            >
                                <strong className="text-rose-300">
                                    {fow.score}/{fow.wicketNumber}
                                </strong>{' '}
                                ({fow.batter}, {fow.overs})
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {/* Bowling Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
                <table className="w-full min-w-[420px] text-left text-xs">
                    <thead className="border-b border-slate-800 bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
                        <tr>
                            <th scope="col" className="px-3.5 py-2.5">
                                Bowler
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right">
                                O
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right">
                                R
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right">
                                W
                            </th>
                            <th scope="col" className="px-3.5 py-2.5 text-right">
                                Econ
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                        {innings.bowlers.length === 0 ? (
                            <tr>
                                <td colSpan={5} className="px-3.5 py-6 text-center text-slate-500">
                                    No bowling data recorded yet for this innings.
                                </td>
                            </tr>
                        ) : (
                            innings.bowlers.map((bowler) => (
                                <tr key={bowler.name} className="hover:bg-slate-900/50">
                                    <td className="px-3.5 py-2.5 font-semibold text-slate-100">
                                        {bowler.name}
                                        {innings.bowler === bowler.name && (
                                            <span className="ml-1.5 text-[10px] font-bold uppercase text-emerald-400">
                                                • Live
                                            </span>
                                        )}
                                    </td>
                                    <td className="px-2.5 py-2.5 text-right font-mono text-slate-300">
                                        {bowler.overs}
                                    </td>
                                    <td className="px-2.5 py-2.5 text-right font-mono text-slate-300">
                                        {bowler.runsConceded}
                                    </td>
                                    <td className="px-2.5 py-2.5 text-right font-mono font-bold text-emerald-300">
                                        {bowler.wickets}
                                    </td>
                                    <td className="px-3.5 py-2.5 text-right font-mono text-slate-400">
                                        {bowler.economy.toFixed(2)}
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

export function CommentaryScorecardPanel({
    scoreboard,
    balls,
    summaries,
}: CommentaryScorecardPanelProps) {
    const [subTab, setSubTab] = useState<'feed' | 'scorecard'>('feed');
    const [selectedInnings, setSelectedInnings] = useState<1 | 2>(
        scoreboard.match.currentInnings
    );
    const [visibleCount, setVisibleCount] = useState(40);

    useEffect(() => {
        if (!scoreboard.innings2 && selectedInnings === 2) {
            setSelectedInnings(1);
        }
    }, [scoreboard.innings2, selectedInnings]);

    const reversedBalls = [...balls].reverse();
    const displayedBalls = reversedBalls.slice(0, visibleCount);
    const hasMoreBalls = reversedBalls.length > visibleCount;

    const activeScorecardInnings =
        selectedInnings === 2 && scoreboard.innings2
            ? scoreboard.innings2
            : scoreboard.innings1;

    return (
        <section
            aria-label="Commentary and scorecard"
            className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg"
        >
            {/* Sub-navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                <div
                    role="tablist"
                    aria-label="Match view mode"
                    className="inline-flex rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800"
                >
                    <button
                        type="button"
                        role="tab"
                        id="subtab-feed"
                        aria-selected={subTab === 'feed'}
                        aria-controls="subpanel-feed"
                        onClick={() => setSubTab('feed')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${subTab === 'feed'
                            ? 'bg-emerald-500 text-slate-950 shadow'
                            : 'text-slate-400 hover:text-slate-200'
                            }`}
                    >
                        <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                        Ball-by-Ball
                    </button>
                    <button
                        type="button"
                        role="tab"
                        id="subtab-scorecard"
                        aria-selected={subTab === 'scorecard'}
                        aria-controls="subpanel-scorecard"
                        onClick={() => setSubTab('scorecard')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${subTab === 'scorecard'
                            ? 'bg-emerald-500 text-slate-950 shadow'
                            : 'text-slate-400 hover:text-slate-200'
                            }`}
                    >
                        <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                        Scorecard
                    </button>
                </div>

                <span className="text-xs text-slate-400">
                    {balls.length} deliver{balls.length === 1 ? 'y' : 'ies'} in cycle
                </span>
            </div>

            {/* G2: AI Innings Summary Highlight Cards */}
            {summaries.length > 0 && (
                <div className="mt-4 space-y-3">
                    {summaries.map((item) => (
                        <article
                            key={`${item.cycleNumber}-${item.innings}`}
                            aria-label={`AI Innings ${item.innings} Summary`}
                            className="rounded-xl border border-emerald-500/25 bg-gradient-to-br from-emerald-950/35 to-slate-950/80 p-3.5"
                        >
                            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
                                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                                Innings {item.innings} AI Summary
                            </div>
                            <p className="mt-1.5 text-sm leading-relaxed text-slate-100">
                                {item.summary}
                            </p>
                            <ul className="mt-2.5 space-y-1.5">
                                {item.highlights.map((hl, idx) => (
                                    <li
                                        key={idx}
                                        className="flex items-start gap-2 text-xs text-slate-300"
                                    >
                                        <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 font-mono text-[10px] font-bold text-emerald-300">
                                            {idx + 1}
                                        </span>
                                        <span>{hl}</span>
                                    </li>
                                ))}
                            </ul>
                        </article>
                    ))}
                </div>
            )}

            {/* Tab Panel: Ball-by-Ball Commentary */}
            {subTab === 'feed' ? (
                <div
                    id="subpanel-feed"
                    role="tabpanel"
                    aria-labelledby="subtab-feed"
                    className="mt-4"
                >
                    {displayedBalls.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 py-10 text-center">
                            <p className="text-sm font-semibold text-slate-300">
                                Match cycle starting up
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                                Deliveries and live AI commentary will stream here automatically.
                            </p>
                        </div>
                    ) : (
                        <>
                            <ol className="space-y-2.5" aria-label="Ball by ball commentary feed">
                                {displayedBalls.map((ball) => {
                                    const badge = outcomeBadge(ball);
                                    const isEndOfOver = ball.isLegal && ball.ballInOver === 6;
                                    return (
                                        <li
                                            key={ball.seq}
                                            className={`rounded-xl border p-3 transition ${ball.isWicket
                                                ? 'border-rose-500/35 bg-rose-950/20'
                                                : ball.runsBatter === 6 || ball.runsBatter === 4
                                                    ? 'border-emerald-500/25 bg-slate-950/85'
                                                    : 'border-slate-800/80 bg-slate-950/70'
                                                }`}
                                        >
                                            <div className="flex items-start gap-3">
                                                <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                                                    <span
                                                        className={`inline-flex h-8 w-8 items-center justify-center rounded-full font-mono text-xs ${badge.className}`}
                                                    >
                                                        {badge.label}
                                                    </span>
                                                    <span className="font-mono text-[11px] font-semibold text-slate-400">
                                                        {ball.overNumber - 1}.{ball.ballInOver}
                                                    </span>
                                                </div>

                                                <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                                                        <span className="font-semibold text-slate-200">
                                                            {ball.bowler}{' '}
                                                            <span className="font-normal text-slate-400">to</span>{' '}
                                                            {ball.striker}
                                                        </span>
                                                        <div className="flex items-center gap-1.5">
                                                            {isEndOfOver && (
                                                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                                                                    End of Ov {ball.overNumber}
                                                                </span>
                                                            )}
                                                            <span className="font-mono text-[10px] text-slate-500">
                                                                Inn {ball.innings} • #{ball.seq}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <p className="mt-1.5 text-sm leading-relaxed text-slate-200">
                                                        {ball.commentary ? (
                                                            ball.commentary
                                                        ) : (
                                                            <span className="inline-flex items-center gap-1.5 text-xs italic text-slate-500">
                                                                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                                                                Generating AI commentary…
                                                            </span>
                                                        )}
                                                    </p>
                                                </div>
                                            </div>
                                        </li>
                                    );
                                })}
                            </ol>

                            {hasMoreBalls && (
                                <button
                                    type="button"
                                    onClick={() => setVisibleCount((c) => c + 40)}
                                    className="mt-3 w-full rounded-xl border border-slate-800 bg-slate-950/70 py-2.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800"
                                >
                                    Show older deliveries ({reversedBalls.length - visibleCount} more)
                                </button>
                            )}
                        </>
                    )}
                </div>
            ) : (
                /* Tab Panel: Full Scorecard */
                <div
                    id="subpanel-scorecard"
                    role="tabpanel"
                    aria-labelledby="subtab-scorecard"
                    className="mt-4 space-y-4"
                >
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={() => setSelectedInnings(1)}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${selectedInnings === 1
                                ? 'bg-slate-100 text-slate-950'
                                : 'border border-slate-800 bg-slate-950 text-slate-300 hover:bg-slate-800'
                                }`}
                        >
                            1st Inn: {scoreboard.innings1.battingTeam} ({scoreboard.innings1.runs}/
                            {scoreboard.innings1.wickets})
                        </button>

                        {scoreboard.innings2 && (
                            <button
                                type="button"
                                onClick={() => setSelectedInnings(2)}
                                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${selectedInnings === 2
                                    ? 'bg-slate-100 text-slate-950'
                                    : 'border border-slate-800 bg-slate-950 text-slate-300 hover:bg-slate-800'
                                    }`}
                            >
                                2nd Inn: {scoreboard.innings2.battingTeam} ({scoreboard.innings2.runs}/
                                {scoreboard.innings2.wickets})
                            </button>
                        )}
                    </div>

                    <InningsScorecardTables innings={activeScorecardInnings} />
                </div>
            )}
        </section>
    );
}