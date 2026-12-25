import { pool } from '../../db/pool';
import { cricketEvents } from './cricket.events';
import {
    DeliveryPayload,
    getBallsSince,
    getMatchScoreboard,
    recordBall,
    resetMatchCycle,
} from './match.service';
import { AppError } from '../../utils/errors';

const TEST_MATCH_ID = 'verify_tx_temp';

async function main() {
    const eventLog: string[] = [];

    const offBall = cricketEvents.on('ball_recorded', (e) => {
        eventLog.push(`ball_recorded:seq=${e.ball.seq}`);
    });
    const offOver = cricketEvents.on('over_completed', (e) => {
        eventLog.push(
            `over_completed:inn=${e.innings}:over=${e.overNumber}:runs=${e.runsInOver}`
        );
    });
    const offInn = cricketEvents.on('innings_completed', (e) => {
        eventLog.push(
            `innings_completed:inn=${e.innings}:score=${e.runs}/${e.wickets}:matchDone=${e.matchCompleted}`
        );
    });
    const offReset = cricketEvents.on('match_reset', (e) => {
        eventLog.push(`match_reset:cycle=${e.previousCycle}->${e.newCycle}`);
    });

    try {
        await pool.query('DELETE FROM matches WHERE id = $1', [TEST_MATCH_ID]);
        await pool.query(
            `INSERT INTO matches (
         id, title, team_a, team_b, overs_limit, status,
         cycle_number, current_innings, batting_team, bowling_team
       )
       VALUES ($1, 'TX Test Match', 'Team A', 'Team B', 1, 'live', 1, 1, 'Team A', 'Team B')`,
            [TEST_MATCH_ID]
        );

        const baseInn1: Omit<
            DeliveryPayload,
            'ballInOver' | 'runsBatter' | 'runsExtras' | 'extraType' | 'isLegal'
        > = {
            innings: 1,
            overNumber: 1,
            battingTeam: 'Team A',
            bowlingTeam: 'Team B',
            striker: 'Batter 1',
            nonStriker: 'Batter 2',
            bowler: 'Bowler 1',
            isWicket: false,
            wicketType: null,
            dismissedBatter: null,
        };

        // 1) Wide delivery (seq 1) -> overs must stay 0.0
        const wideRes = await recordBall(TEST_MATCH_ID, {
            ...baseInn1,
            ballInOver: 0,
            runsBatter: 0,
            runsExtras: 1,
            extraType: 'wide',
            isLegal: false,
        });
        if (wideRes.scoreboard.innings1.overs !== '0.0' || wideRes.ball.seq !== 1) {
            throw new Error('Wide delivery failed overs or seq check');
        }

        // 2) 6 legal balls scoring 1 each (seq 2..7) -> total 7/0 in 1.0 ov, target 8
        for (let legal = 1; legal <= 6; legal++) {
            await recordBall(TEST_MATCH_ID, {
                ...baseInn1,
                ballInOver: legal,
                runsBatter: 1,
                runsExtras: 0,
                extraType: null,
                isLegal: true,
            });
        }

        const midBoard = await getMatchScoreboard(TEST_MATCH_ID);
        if (
            midBoard.innings1.runs !== 7 ||
            midBoard.innings1.overs !== '1.0' ||
            midBoard.match.currentInnings !== 2 ||
            midBoard.targetRuns !== 8
        ) {
            throw new Error(`Unexpected mid-match state: ${JSON.stringify(midBoard.match)}`);
        }

        // 3) Innings 2 chases 8 in two legal balls (4 + 4 -> seq 8, 9)
        for (let legal = 1; legal <= 2; legal++) {
            await recordBall(TEST_MATCH_ID, {
                innings: 2,
                overNumber: 1,
                ballInOver: legal,
                battingTeam: 'Team B',
                bowlingTeam: 'Team A',
                striker: 'Chaser 1',
                nonStriker: 'Chaser 2',
                bowler: 'Bowler A',
                runsBatter: 4,
                runsExtras: 0,
                extraType: null,
                isLegal: true,
                isWicket: false,
                wicketType: null,
                dismissedBatter: null,
            });
        }

        const finalBoard = await getMatchScoreboard(TEST_MATCH_ID);
        if (
            finalBoard.match.status !== 'completed' ||
            finalBoard.match.resultText !== 'Team B won by 10 wickets'
        ) {
            throw new Error(`Unexpected completed state: ${JSON.stringify(finalBoard.match)}`);
        }

        // 4) Extra ball on completed match must throw 409
        let rejectedCompleted = false;
        try {
            await recordBall(TEST_MATCH_ID, {
                ...baseInn1,
                innings: 2,
                ballInOver: 3,
                runsBatter: 1,
                runsExtras: 0,
                extraType: null,
                isLegal: true,
            });
        } catch (err) {
            if (err instanceof AppError && err.statusCode === 409) {
                rejectedCompleted = true;
            }
        }
        if (!rejectedCompleted) {
            throw new Error('Completed match did not reject extra delivery with 409');
        }

        // 5) Reset cycle -> cycle 2, lastSeq stays 9
        const resetMeta = await resetMatchCycle(TEST_MATCH_ID, 'Team A', 'Team B');
        if (resetMeta.cycleNumber !== 2 || resetMeta.lastSeq !== 9) {
            throw new Error(`Unexpected reset state: ${JSON.stringify(resetMeta)}`);
        }

        // 6) Verify ?since=6 returns seq 7, 8, 9 in exact order
        const missed = await getBallsSince(TEST_MATCH_ID, 6);
        const seqs = missed.map((b) => b.seq).join(',');
        if (seqs !== '7,8,9') {
            throw new Error(`Expected missed seqs 7,8,9 but got ${seqs}`);
        }

        console.log('All transaction & event checks PASSED!');
        console.log('Emitted events:', eventLog);
    } finally {
        offBall();
        offOver();
        offInn();
        offReset();
        await pool.query('DELETE FROM matches WHERE id = $1', [TEST_MATCH_ID]);
        await pool.end();
    }
}

main().catch((err) => {
    console.error('verification FAILED:', err);
    process.exit(1);
});