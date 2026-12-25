import { getDemoReplay } from './cricsheet.loader';
import { computeMatchScoreboard } from './scoreboard';
import { BallRecord, MatchMeta } from './cricket.types';

const replay = getDemoReplay();

const fakeBalls: BallRecord[] = replay.deliveries.map((d, idx) => ({
    ...d,
    seq: idx + 1,
    cycleNumber: 1,
    commentary: null,
}));

const meta: MatchMeta = {
    id: 'demo',
    title: replay.title,
    teamA: replay.teamA,
    teamB: replay.teamB,
    oversLimit: replay.oversLimit,
    status: 'completed',
    cycleNumber: 1,
    currentInnings: replay.innings2DeliveryCount > 0 ? 2 : 1,
    battingTeam: replay.bowlingFirst,
    bowlingTeam: replay.battingFirst,
    targetRuns: null,
    resultText: null,
    lastSeq: fakeBalls.length,
};

const board = computeMatchScoreboard(meta, fakeBalls);

console.log(`\nMatch: ${replay.title}`);
console.log(`Venue: ${replay.venue ?? 'N/A'} | Date: ${replay.matchDate ?? 'N/A'}`);
console.log(
    `Deliveries: ${replay.deliveries.length} (Inn 1: ${replay.innings1DeliveryCount}, Inn 2: ${replay.innings2DeliveryCount})\n`
);

for (const inn of [board.innings1, board.innings2]) {
    if (!inn) continue;
    const topBatter = [...inn.batters].sort((a, b) => b.runs - a.runs)[0];
    const topBowler = [...inn.bowlers].sort(
        (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
    )[0];

    console.log(
        `Innings ${inn.innings} — ${inn.battingTeam}: ${inn.runs}/${inn.wickets} (${inn.overs} ov, RR ${inn.runRate}, Extras ${inn.extras.total})`
    );
    if (topBatter) {
        console.log(
            `  Top Scorer: ${topBatter.name} — ${topBatter.runs} (${topBatter.balls}b, ${topBatter.fours}x4, ${topBatter.sixes}x6, SR ${topBatter.strikeRate})`
        );
    }
    if (topBowler) {
        console.log(
            `  Best Bowler: ${topBowler.name} — ${topBowler.wickets}/${topBowler.runsConceded} (${topBowler.overs} ov, Econ ${topBowler.economy})`
        );
    }
}