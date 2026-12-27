import {
    AskCitation,
    InningsAnalytics,
    MatchAnalytics,
    OverAnalytics,
    QueryScopedContext,
    RankedBatter,
    RankedBowler,
} from './ask.analytics';
import {
    detectObviousOutOfScope,
    STANDARD_REFUSAL_MESSAGE,
} from './ask.verifier';

export interface DeterministicAskResult {
    handled: boolean;
    status: 'answered' | 'refused';
    answer: string;
    citations: AskCitation[];
}

function getScopedInnings(
    analytics: MatchAnalytics,
    retrieved: QueryScopedContext
): InningsAnalytics | null {
    if (retrieved.scopedInnings === 1) return analytics.innings1;
    if (retrieved.scopedInnings === 2) return analytics.innings2;
    return null;
}

function formatTiedNames<T extends { name: string }>(items: T[]): string {
    if (items.length === 1) return items[0].name;
    if (items.length === 2) return `${items[0].name} and ${items[1].name}`;
    return `${items.slice(0, -1).map((i) => i.name).join(', ')}, and ${items[items.length - 1].name}`;
}

function scopeLabel(scoped: InningsAnalytics | null): string {
    return scoped
        ? `in Innings ${scoped.innings} (${scoped.battingTeam})`
        : 'in the match';
}

function formatTopScorersAnswer(
    top: RankedBatter[],
    scoped: InningsAnalytics | null
): DeterministicAskResult {
    if (top.length === 0) {
        return {
            handled: true,
            status: 'answered',
            answer: 'No deliveries have been bowled yet in the current match cycle, so there is no top scorer yet.',
            citations: [],
        };
    }

    const bestRuns = top[0].runs;
    const tied = top.filter((b) => b.runs === bestRuns);
    const label = scopeLabel(scoped);

    if (tied.length === 1) {
        const leader = tied[0];
        return {
            handled: true,
            status: 'answered',
            answer: `The top scorer ${label} is ${leader.name} (${leader.team}) with ${leader.runs} runs off ${leader.balls} balls (${leader.fours} fours, ${leader.sixes} sixes, SR ${leader.strikeRate}).`,
            citations: [
                { label: 'Top scorer', value: `${leader.name} — ${leader.runs} (${leader.balls})` },
                { label: 'Strike rate', value: `${leader.strikeRate}` },
            ],
        };
    }

    const summary = tied
        .map((b) => `${b.name} (${b.team}, ${b.runs} off ${b.balls})`)
        .join(', ');
    return {
        handled: true,
        status: 'answered',
        answer: `The top scorers ${label} are tied at ${bestRuns} runs: ${summary}.`,
        citations: tied.slice(0, 3).map((b) => ({
            label: b.name,
            value: `${b.runs} (${b.balls})`,
        })),
    };
}

function formatTopWicketsAnswer(
    top: RankedBowler[],
    scoped: InningsAnalytics | null
): DeterministicAskResult {
    if (top.length === 0 || top[0].wickets === 0) {
        return {
            handled: true,
            status: 'answered',
            answer: `No bowler has taken a wicket yet ${scopeLabel(scoped)}.`,
            citations: [],
        };
    }

    const bestWickets = top[0].wickets;
    const tied = top.filter((bw) => bw.wickets === bestWickets);
    const label = scoped
        ? `in Innings ${scoped.innings} (${scoped.bowlingTeam})`
        : 'in the match';

    if (tied.length === 1) {
        const bw = tied[0];
        return {
            handled: true,
            status: 'answered',
            answer: `The leading wicket-taker ${label} is ${bw.name} (${bw.team}) with ${bw.wickets}/${bw.runsConceded} in ${bw.overs} overs (economy ${bw.economy}).`,
            citations: [
                { label: 'Top bowler', value: `${bw.name} — ${bw.wickets}/${bw.runsConceded}` },
                { label: 'Overs / Econ', value: `${bw.overs} / ${bw.economy}` },
            ],
        };
    }

    const summary = tied
        .map((bw) => `${bw.name} (${bw.wickets}/${bw.runsConceded} in ${bw.overs} ov)`)
        .join(', ');
    return {
        handled: true,
        status: 'answered',
        answer: `The leading wicket-takers ${label} are tied on ${bestWickets} wickets: ${summary}.`,
        citations: tied.slice(0, 3).map((bw) => ({
            label: bw.name,
            value: `${bw.wickets}/${bw.runsConceded} (${bw.overs})`,
        })),
    };
}

function formatBestEconomyAnswer(
    list: RankedBowler[],
    qualification: string,
    scoped: InningsAnalytics | null
): DeterministicAskResult {
    if (list.length === 0) {
        return {
            handled: true,
            status: 'answered',
            answer: 'No legal deliveries have been bowled yet, so economy rates are not available yet.',
            citations: [],
        };
    }

    const bestEco = list[0].economy;
    const tied = list.filter((bw) => bw.economy === bestEco);
    const label = scoped
        ? `in Innings ${scoped.innings} (${scoped.bowlingTeam})`
        : 'in the match';

    if (tied.length === 1) {
        const bw = tied[0];
        return {
            handled: true,
            status: 'answered',
            answer: `The most economical bowler ${label} (${qualification}) is ${bw.name} (${bw.team}) with an economy of ${bw.economy} (${bw.wickets}/${bw.runsConceded} in ${bw.overs} overs).`,
            citations: [
                { label: 'Best economy', value: `${bw.name} — ${bw.economy}` },
                { label: 'Figures', value: `${bw.wickets}/${bw.runsConceded} (${bw.overs})` },
            ],
        };
    }

    return {
        handled: true,
        status: 'answered',
        answer: `Best economy ${label} (${qualification}) is tied at ${bestEco} between ${formatTiedNames(tied)}.`,
        citations: tied.slice(0, 3).map((bw) => ({
            label: bw.name,
            value: `Econ ${bw.economy} (${bw.overs})`,
        })),
    };
}

function formatOverLeaderAnswer(
    overs: OverAnalytics[],
    kind: 'highest' | 'lowest'
): DeterministicAskResult {
    if (overs.length === 0) {
        return {
            handled: true,
            status: 'answered',
            answer:
                kind === 'highest'
                    ? 'No overs have been bowled yet in the current match cycle.'
                    : 'No completed overs have been bowled yet in the current match cycle.',
            citations: [],
        };
    }

    const word = kind === 'highest' ? 'highest-scoring' : 'most economical completed';
    if (overs.length === 1) {
        const o = overs[0];
        return {
            handled: true,
            status: 'answered',
            answer: `The ${word} over is Over ${o.over} of Innings ${o.innings} (${o.battingTeam}), bowled by ${o.bowlers.join(' / ')}, going for ${o.runs} runs (${o.wickets} wicket${o.wickets === 1 ? '' : 's'}, ${o.fours} fours, ${o.sixes} sixes).`,
            citations: [
                { label: `Inn ${o.innings} • Over ${o.over}`, value: `${o.runs} runs, ${o.wickets}W` },
                { label: 'Bowler', value: o.bowlers.join(' / ') },
            ],
        };
    }

    const runs = overs[0].runs;
    const desc = overs
        .map((o) => `Inn ${o.innings} Over ${o.over} (${o.battingTeam}, ${o.wickets}W)`)
        .join(', ');
    return {
        handled: true,
        status: 'answered',
        answer: `The ${word} over is tied at ${runs} runs: ${desc}.`,
        citations: overs.slice(0, 3).map((o) => ({
            label: `Inn ${o.innings} • Ov ${o.over}`,
            value: `${o.runs} runs`,
        })),
    };
}

export function buildDeterministicFallbackAnswer(
    question: string,
    analytics: MatchAnalytics,
    retrieved: QueryScopedContext
): DeterministicAskResult {
    const q = question.toLowerCase();

    if (detectObviousOutOfScope(question)) {
        return {
            handled: true,
            status: 'refused',
            answer: STANDARD_REFUSAL_MESSAGE,
            citations: [],
        };
    }

    const scoped = getScopedInnings(analytics, retrieved);
    const active =
        scoped ??
        (analytics.match.currentInnings === 2 && analytics.innings2
            ? analytics.innings2
            : analytics.innings1);

    // 1. Specific over lookup (e.g., "What happened in over 3?")
    if (
        retrieved.matchedOvers.length > 0 &&
        !/\b(highest|biggest|most runs|expensive|lowest|economical|best over)\b/.test(q)
    ) {
        const parts = retrieved.matchedOvers.map(({ summary }) => {
            const extraNote = summary.extras > 0 ? `, ${summary.extras} extras` : '';
            const maidenNote = summary.isMaiden ? ' (maiden)' : '';
            return `Innings ${summary.innings} Over ${summary.over} (${summary.battingTeam}, bowled by ${summary.bowlers.join(' / ')}): ${summary.runs} runs, ${summary.wickets} wicket${summary.wickets === 1 ? '' : 's'}, ${summary.fours} fours, ${summary.sixes} sixes${extraNote}${maidenNote}`;
        });
        return {
            handled: true,
            status: 'answered',
            answer: `${parts.join('. ')}.`,
            citations: retrieved.matchedOvers.slice(0, 3).map(({ summary }) => ({
                label: `Inn ${summary.innings} • Ov ${summary.over}`,
                value: `${summary.runs}/${summary.wickets} (${summary.legalBalls} legal)`,
            })),
        };
    }

    // 2. Head-to-head matchup (e.g., "Warner vs Sandeep Sharma")
    if (retrieved.matchedMatchups.length > 0 && retrieved.matchedPlayers.length >= 2) {
        const lines = retrieved.matchedMatchups.map(
            (m) =>
                `${m.batter} vs ${m.bowler} (Inn ${m.innings}): ${m.runs} runs off ${m.balls} balls (${m.fours} fours, ${m.sixes} sixes, ${m.dotBalls} dots, ${m.dismissals} dismissal${m.dismissals === 1 ? '' : 's'}, SR ${m.strikeRate})`
        );
        return {
            handled: true,
            status: 'answered',
            answer: `${lines.join('. ')}.`,
            citations: retrieved.matchedMatchups.slice(0, 3).map((m) => ({
                label: `${m.batter} vs ${m.bowler}`,
                value: `${m.runs} (${m.balls}), ${m.dismissals}W`,
            })),
        };
    }

    // 3. Rolling window momentum query ("last 3 overs", "last 12 balls")
    if (retrieved.rollingWindow) {
        const w = retrieved.rollingWindow;
        return {
            handled: true,
            status: 'answered',
            answer: `In the ${w.label} of Innings ${w.innings}, ${w.runs} runs were scored for ${w.wickets} wicket${w.wickets === 1 ? '' : 's'} (${w.overs} overs, RR ${w.runRate}, ${w.fours} fours, ${w.sixes} sixes, ${w.dotBalls} dots).`,
            citations: [
                { label: w.label, value: `${w.runs}/${w.wickets}` },
                { label: 'Run rate', value: `${w.runRate}` },
            ],
        };
    }

    // 4. Highest / lowest scoring over
    if (
        /\bover\b/.test(q) &&
        /\b(highest|biggest|most\s+runs?|most\s+expensive|costliest|best\s+batting)\b/.test(q)
    ) {
        const list = scoped
            ? scoped.leaders.highestScoringOvers
            : analytics.overallLeaders.highestScoringOvers;
        return formatOverLeaderAnswer(list, 'highest');
    }

    if (
        /\bover\b/.test(q) &&
        /\b(lowest|cheapest|most\s+economical|tightest|maiden|best\s+bowling)\b/.test(q)
    ) {
        const list = scoped
            ? scoped.leaders.mostEconomicalOvers
            : analytics.overallLeaders.mostEconomicalOvers;
        return formatOverLeaderAnswer(list, 'lowest');
    }

    // 5. Maiden overs
    if (/\bmaiden(s)?\b/.test(q)) {
        const maidenOvers = (scoped ? [scoped] : analytics.innings2 ? [analytics.innings1, analytics.innings2] : [analytics.innings1])
            .flatMap((inn) => inn.overSummaries.filter((o) => o.isMaiden));
        if (maidenOvers.length === 0) {
            return {
                handled: true,
                status: 'answered',
                answer: `No maiden overs have been bowled yet ${scopeLabel(scoped)}.`,
                citations: [{ label: 'Maidens', value: '0' }],
            };
        }
        const desc = maidenOvers
            .map((o) => `Inn ${o.innings} Over ${o.over} (${o.bowlers.join(' / ')})`)
            .join(', ');
        return {
            handled: true,
            status: 'answered',
            answer: `There ${maidenOvers.length === 1 ? 'has been 1 maiden over' : `have been ${maidenOvers.length} maiden overs`} ${scopeLabel(scoped)}: ${desc}.`,
            citations: [{ label: 'Maidens', value: String(maidenOvers.length) }],
        };
    }

    // 6. Best economy bowler
    if (/\beconomy\b|\beconomical\b|\bleast\s+runs\b/.test(q) && retrieved.matchedPlayers.length === 0) {
        const leaders = scoped ? scoped.leaders : analytics.overallLeaders;
        return formatBestEconomyAnswer(
            leaders.bestEconomyBowlers,
            leaders.economyQualification,
            scoped
        );
    }

    // 7. Single-player lookup (stats, boundaries, economy, dismissal)
    if (retrieved.playerDetails.length === 1 && !/\b(top\s+scorer|most\s+runs|highest\s+scorer|most\s+wickets)\b/.test(q)) {
        const detail = retrieved.playerDetails[0];
        const parts: string[] = [];
        const citations: AskCitation[] = [];

        for (const entry of detail.innings) {
            if (entry.batting) {
                const b = entry.batting;
                const status = b.isOut ? `out (${b.dismissal ?? 'dismissed'})` : 'not out';
                if (/\b(out|dismiss|wicket)\b/.test(q) && entry.dismissalBall) {
                    parts.push(
                        `${detail.name} (${entry.team}, Inn ${entry.innings}) was dismissed at ${entry.dismissalBall.ballLabel} (${b.dismissal ?? b.runs + ' runs'}) after scoring ${b.runs} off ${b.balls} balls`
                    );
                } else {
                    parts.push(
                        `${detail.name} (${entry.team}, Inn ${entry.innings}) batting: ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, ${b.dotBalls} dots, SR ${b.strikeRate}), ${status}`
                    );
                }
                citations.push({
                    label: `${detail.name} batting`,
                    value: `${b.runs} (${b.balls})`,
                });
            }
            if (entry.bowling) {
                const bw = entry.bowling;
                parts.push(
                    `${detail.name} (${entry.team}, Inn ${entry.innings}) bowling: ${bw.wickets}/${bw.runsConceded} in ${bw.overs} overs (economy ${bw.economy}, ${bw.dotBalls} dots, ${bw.maidens} maidens)`
                );
                citations.push({
                    label: `${detail.name} bowling`,
                    value: `${bw.wickets}/${bw.runsConceded} (${bw.overs})`,
                });
            }
        }

        if (parts.length > 0) {
            return {
                handled: true,
                status: 'answered',
                answer: `${parts.join('. ')}.`,
                citations: citations.slice(0, 3),
            };
        }
    }

    // 8. Top scorer / most runs
    if (
        q.includes('top scorer') ||
        q.includes('most runs') ||
        q.includes('highest scorer') ||
        q.includes('leading scorer') ||
        q.includes('leading run')
    ) {
        const leaders = scoped ? scoped.leaders : analytics.overallLeaders;
        return formatTopScorersAnswer(leaders.topScorers, scoped);
    }

    // 9. Top wicket-taker / most wickets
    if (
        q.includes('wicket') &&
        (q.includes('most') || q.includes('top') || q.includes('best') || q.includes('leading'))
    ) {
        const leaders = scoped ? scoped.leaders : analytics.overallLeaders;
        return formatTopWicketsAnswer(leaders.topWicketTakers, scoped);
    }

    // 10. Most sixes / most fours / total boundaries
    if (/\b(most|top|highest)\s+(sixes|6s)\b/.test(q)) {
        const leaders = scoped ? scoped.leaders : analytics.overallLeaders;
        const list = leaders.mostSixes;
        if (list.length === 0) {
            return {
                handled: true,
                status: 'answered',
                answer: `No sixes have been hit yet ${scopeLabel(scoped)}.`,
                citations: [{ label: 'Sixes', value: '0' }],
            };
        }
        const max = list[0].sixes;
        const tied = list.filter((b) => b.sixes === max);
        return {
            handled: true,
            status: 'answered',
            answer: `${formatTiedNames(tied)} hit the most sixes ${scopeLabel(scoped)} with ${max} six${max === 1 ? '' : 'es'}.`,
            citations: tied.slice(0, 3).map((b) => ({
                label: b.name,
                value: `${b.sixes} sixes`,
            })),
        };
    }

    if (/\b(most|top|highest)\s+(fours|4s)\b/.test(q)) {
        const leaders = scoped ? scoped.leaders : analytics.overallLeaders;
        const list = leaders.mostFours;
        if (list.length === 0) {
            return {
                handled: true,
                status: 'answered',
                answer: `No fours have been hit yet ${scopeLabel(scoped)}.`,
                citations: [{ label: 'Fours', value: '0' }],
            };
        }
        const max = list[0].fours;
        const tied = list.filter((b) => b.fours === max);
        return {
            handled: true,
            status: 'answered',
            answer: `${formatTiedNames(tied)} hit the most fours ${scopeLabel(scoped)} with ${max} four${max === 1 ? '' : 's'}.`,
            citations: tied.slice(0, 3).map((b) => ({
                label: b.name,
                value: `${b.fours} fours`,
            })),
        };
    }

    if (/\b(boundar(?:y|ies)|fours|sixes|4s|6s)\b/.test(q)) {
        const fours = scoped ? scoped.totalFours : analytics.overallLeaders.totalMatchFours;
        const sixes = scoped ? scoped.totalSixes : analytics.overallLeaders.totalMatchSixes;
        const total = fours + sixes;
        return {
            handled: true,
            status: 'answered',
            answer: `There have been ${total} total boundaries ${scopeLabel(scoped)}: ${fours} fours and ${sixes} sixes.`,
            citations: [
                { label: 'Total boundaries', value: String(total) },
                { label: 'Split', value: `${fours} fours • ${sixes} sixes` },
            ],
        };
    }

    // 11. Partnerships
    if (/\bpartnership|stand\b/.test(q)) {
        if (/\b(current|unbroken|active)\b/.test(q) && active.currentPartnership) {
            const p = active.currentPartnership;
            return {
                handled: true,
                status: 'answered',
                answer: `The current partnership (${active.battingTeam}) between ${p.batter1} and ${p.batter2} is worth ${p.runs} runs off ${p.balls} balls (${p.fours} fours, ${p.sixes} sixes).`,
                citations: [
                    { label: 'Current stand', value: `${p.runs} (${p.balls})` },
                    { label: 'Pair', value: `${p.batter1} & ${p.batter2}` },
                ],
            };
        }
        const best = scoped
            ? scoped.leaders.highestPartnership
            : analytics.overallLeaders.highestPartnership;
        if (!best) {
            return {
                handled: true,
                status: 'answered',
                answer: 'No partnership data is available yet in the current match cycle.',
                citations: [],
            };
        }
        return {
            handled: true,
            status: 'answered',
            answer: `The highest partnership ${scopeLabel(scoped)} is ${best.runs} runs off ${best.balls} balls between ${best.batter1} and ${best.batter2} (${best.battingTeam}, Innings ${best.innings}, ${best.isUnbroken ? 'unbroken' : `ended at ${best.endScore}/${best.wicketNumber}`}).`,
            citations: [
                { label: 'Best stand', value: `${best.runs} (${best.balls})` },
                { label: 'Pair', value: `${best.batter1} & ${best.batter2}` },
            ],
        };
    }

    // 12. Phase breakdown (powerplay, middle, death)
    if (/\b(powerplay|middle\s+overs?|death\s+overs?)\b/.test(q)) {
        const phaseKey = q.includes('powerplay')
            ? 'powerplay'
            : q.includes('middle')
                ? 'middle'
                : 'death';
        const phase = active.phases.find((p) => p.phase === phaseKey);
        if (!phase) {
            return {
                handled: true,
                status: 'answered',
                answer: `The ${phaseKey} phase has not been bowled yet in Innings ${active.innings}.`,
                citations: [],
            };
        }
        return {
            handled: true,
            status: 'answered',
            answer: `In the ${phase.phase} phase (Overs ${phase.startOver}-${phase.endOver}) of Innings ${active.innings} (${active.battingTeam}), they scored ${phase.runs}/${phase.wickets} in ${phase.overs} overs (RR ${phase.runRate}, ${phase.fours} fours, ${phase.sixes} sixes, ${phase.dotBalls} dots).`,
            citations: [
                { label: `${phase.phase} (${phase.startOver}-${phase.endOver})`, value: `${phase.runs}/${phase.wickets}` },
                { label: 'Run rate', value: `${phase.runRate}` },
            ],
        };
    }

    // 13. Extras breakdown
    if (/\b(extras?|wides?|no[- ]?balls?|byes?|leg[- ]?byes?)\b/.test(q)) {
        const ex = active.extras;
        return {
            handled: true,
            status: 'answered',
            answer: `${active.battingTeam} have ${ex.total} extras in Innings ${active.innings}: ${ex.wides} wides, ${ex.noballs} no-balls, ${ex.byes} byes, and ${ex.legbyes} leg-byes.`,
            citations: [
                { label: 'Total extras', value: String(ex.total) },
                { label: 'Breakdown', value: `wd ${ex.wides}, nb ${ex.noballs}, b ${ex.byes}, lb ${ex.legbyes}` },
            ],
        };
    }

    // 14. Dot balls
    if (/\bdot\s+balls?|\bdots\b/.test(q)) {
        const dots = scoped
            ? scoped.totalDotBalls
            : analytics.overallLeaders.totalMatchDotBalls;
        return {
            handled: true,
            status: 'answered',
            answer: `There have been ${dots} dot balls bowled ${scopeLabel(scoped)}.`,
            citations: [{ label: 'Dot balls', value: String(dots) }],
        };
    }

    // 15. Fall of wickets
    if (/\bfall\s+of\s+wickets?|fow|how\s+many\s+wickets|last\s+wicket|latest\s+wicket\b/.test(q)) {
        if (active.fallOfWickets.length === 0) {
            return {
                handled: true,
                status: 'answered',
                answer: `No wickets have fallen yet in Innings ${active.innings} (${active.battingTeam}).`,
                citations: [{ label: 'Wickets', value: '0' }],
            };
        }
        const latest = active.fallOfWickets[active.fallOfWickets.length - 1];
        return {
            handled: true,
            status: 'answered',
            answer: `${active.battingTeam} have lost ${active.wickets} wicket${active.wickets === 1 ? '' : 's'} in Innings ${active.innings}. The latest was ${latest.batter} (${latest.wicketType ?? 'out'} by ${latest.bowler}) at ${latest.score}/${latest.wicketNumber} (${latest.overs} ov).`,
            citations: [
                { label: 'Latest wicket', value: `${latest.batter} (${latest.score}/${latest.wicketNumber})` },
                { label: 'Bowler', value: latest.bowler },
            ],
        };
    }

    // 16. Current crease / batters / bowler
    if (/\b(batting\s+now|at\s+the\s+crease|current\s+batters?|who\s+is\s+batting|striker|current\s+bowler|who\s+is\s+bowling)\b/.test(q)) {
        if (!active.currentStriker && !active.currentBowler) {
            return {
                handled: true,
                status: 'answered',
                answer: 'No deliveries have been bowled yet in the current match cycle.',
                citations: [],
            };
        }
        const strikerStats = active.batters.find((b) => b.name === active.currentStriker);
        const nonStrikerStats = active.batters.find((b) => b.name === active.currentNonStriker);
        const bowlerStats = active.bowlers.find((bw) => bw.name === active.currentBowler);
        const parts: string[] = [];
        const citations: AskCitation[] = [];
        if (strikerStats) {
            parts.push(`${strikerStats.name} is on ${strikerStats.runs} (${strikerStats.balls})`);
            citations.push({ label: 'Striker', value: `${strikerStats.name} ${strikerStats.runs} (${strikerStats.balls})` });
        }
        if (nonStrikerStats) {
            parts.push(`${nonStrikerStats.name} is on ${nonStrikerStats.runs} (${nonStrikerStats.balls})`);
        }
        if (bowlerStats) {
            parts.push(`${bowlerStats.name} is bowling with ${bowlerStats.wickets}/${bowlerStats.runsConceded} (${bowlerStats.overs} ov)`);
            citations.push({ label: 'Bowler', value: `${bowlerStats.name} ${bowlerStats.wickets}/${bowlerStats.runsConceded}` });
        }
        return {
            handled: true,
            status: 'answered',
            answer: `${parts.join(', ')}.`,
            citations,
        };
    }

    // 17. Score / run rate / target / chase / match result
    if (
        /\b(score|overs?|run\s*rate|crr|rrr|target|chase|equation|need|required|winning|won|result|status|summary)\b/.test(q)
    ) {
        const m = analytics.match;
        if (scoped && scoped.innings !== m.currentInnings) {
            return {
                handled: true,
                status: 'answered',
                answer: `${scoped.battingTeam} finished Innings ${scoped.innings} on ${scoped.score} in ${scoped.overs} overs (run rate ${scoped.runRate}).`,
                citations: [
                    { label: `Innings ${scoped.innings}`, value: `${scoped.score} (${scoped.overs})` },
                    { label: 'Run rate', value: `${scoped.runRate}` },
                ],
            };
        }
        const chase =
            m.status === 'completed' && m.resultText
                ? ` Result: ${m.resultText}.`
                : m.targetRuns !== null
                    ? ` Target: ${m.targetRuns} (need ${m.requiredRuns} off ${m.remainingBalls} balls${m.requiredRunRate !== null ? `, RRR ${m.requiredRunRate}` : ''}).`
                    : '';
        const citations: AskCitation[] = [
            { label: m.battingTeam, value: `${m.currentScore} (${m.currentOvers})` },
            { label: 'CRR', value: `${m.currentRunRate}` },
        ];
        if (m.targetRuns !== null) {
            citations.push({ label: 'Target', value: String(m.targetRuns) });
        }
        return {
            handled: true,
            status: 'answered',
            answer: `${m.battingTeam} are ${m.currentScore} in ${m.currentOvers} overs (run rate ${m.currentRunRate}).${chase}`,
            citations,
        };
    }

    return {
        handled: false,
        status: 'refused',
        answer: STANDARD_REFUSAL_MESSAGE,
        citations: [],
    };
}
