import 'dotenv/config';
import crypto from 'crypto';
import WebSocket from 'ws';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_BASE = BASE_URL.replace(/^http/, 'ws');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'OkPassword@123';

type Bucket = '0-5' | '6-10' | '11+';

interface MatchScoreboardResponse {
    match: {
        status: string;
        cycleNumber: number;
        currentInnings: 1 | 2;
    };
    currentOver: number;
    nextPredictableOver: { innings: 1 | 2; over: number } | null;
}

interface SimulateResponse {
    ball: {
        seq: number;
        innings: 1 | 2;
        overNumber: number;
        ballInOver: number;
        isLegal: boolean;
        runsTotal: number;
    };
    overCompleted: boolean;
}

interface LeaderboardEntry {
    rank: number;
    userId: string;
    name: string;
    points: number;
    exactCalls: number;
    adjacentCalls: number;
}

interface LeaderboardWsFrame {
    type: 'leaderboard';
    matchId: string;
    cycleNumber: number;
    innings: 1 | 2;
    overNumber: number;
    runsInOver: number;
    actualBucket: Bucket;
    scoredCount: number;
    leaderboard: LeaderboardEntry[];
}

function expectedPoints(predicted: Bucket, actual: Bucket): number {
    const order: Record<Bucket, number> = { '0-5': 0, '6-10': 1, '11+': 2 };
    const diff = Math.abs(order[predicted] - order[actual]);
    if (diff === 0) return 10;
    if (diff === 1) return 3;
    return 0;
}

async function loginAdmin(): Promise<string> {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    if (!res.ok) throw new Error(`Admin login failed: ${res.status}`);
    return ((await res.json()) as { token: string }).token;
}

async function signupFan(label: string): Promise<{ token: string; userId: string; name: string }> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const name = `PredFan ${label} ${suffix}`;
    const res = await fetch(`${BASE_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: `pred_${label.toLowerCase()}_${suffix}@test.com`,
            password: 'password123',
            name,
        }),
    });
    if (!res.ok) throw new Error(`Signup failed (${res.status}): ${await res.text()}`);
    const data = (await res.json()) as { token: string; user: { id: string; name: string } };
    return { token: data.token, userId: data.user.id, name: data.user.name };
}

async function getDemoBoard(): Promise<MatchScoreboardResponse> {
    const res = await fetch(`${BASE_URL}/api/matches/demo`);
    if (!res.ok) throw new Error(`GET /api/matches/demo failed: ${res.status}`);
    return (await res.json()) as MatchScoreboardResponse;
}

async function postPrediction(
    token: string,
    payload: { innings: 1 | 2; over: number; bucket: Bucket }
): Promise<Response> {
    return fetch(`${BASE_URL}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });
}

async function simulateDot(adminToken: string): Promise<SimulateResponse> {
    const res = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ runs: 0 }),
    });
    if (!res.ok) throw new Error(`Simulate failed (${res.status}): ${await res.text()}`);
    return (await res.json()) as SimulateResponse;
}

function openSocket(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    });
}

async function main() {
    console.log(`Testing M4 Predictions & Leaderboard at ${BASE_URL} ...`);

    const adminToken = await loginAdmin();
    const [fanLow, fanMid, fanHigh, fanLate] = await Promise.all([
        signupFan('Low'),
        signupFan('Mid'),
        signupFan('High'),
        signupFan('Late'),
    ]);

    let board = await getDemoBoard();
    if (!board.nextPredictableOver || board.match.status === 'completed') {
        await simulateDot(adminToken);
        board = await getDemoBoard();
    }

    const target = board.nextPredictableOver!;
    const startedOver = board.currentOver;

    // 1. Unauthenticated prediction must return 401
    const unauthRes = await fetch(`${BASE_URL}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ innings: target.innings, over: target.over, bucket: '0-5' }),
    });
    if (unauthRes.status !== 401) {
        throw new Error(`Expected 401 for unauthenticated prediction, got ${unauthRes.status}`);
    }

    // 2. Predicting an already-started over must return 409
    if (startedOver >= 1) {
        const lockedRes = await postPrediction(fanLow.token, {
            innings: board.match.currentInnings,
            over: startedOver,
            bucket: '6-10',
        });
        if (lockedRes.status !== 409) {
            throw new Error(
                `Expected 409 for already-started over ${startedOver}, got ${lockedRes.status}`
            );
        }
    }
    console.log('1/5 Auth (401) and already-started over lock (409) PASSED');

    // 3. Submit all three buckets for the next upcoming over
    const [rLow, rMid, rHigh] = await Promise.all([
        postPrediction(fanLow.token, { innings: target.innings, over: target.over, bucket: '0-5' }),
        postPrediction(fanMid.token, { innings: target.innings, over: target.over, bucket: '6-10' }),
        postPrediction(fanHigh.token, { innings: target.innings, over: target.over, bucket: '11+' }),
    ]);
    if (rLow.status !== 201 || rMid.status !== 201 || rHigh.status !== 201) {
        throw new Error(
            `Expected 201 for predictions on Inn${target.innings} Ov${target.over}, got ${rLow.status}/${rMid.status}/${rHigh.status}`
        );
    }

    // Duplicate prediction for same fan & over must return 409
    const dupRes = await postPrediction(fanLow.token, {
        innings: target.innings,
        over: target.over,
        bucket: '6-10',
    });
    if (dupRes.status !== 409) {
        throw new Error(`Expected 409 for duplicate prediction, got ${dupRes.status}`);
    }
    console.log(
        `2/5 Valid predictions (201) for Inn${target.innings} Ov${target.over} and duplicate reject (409) PASSED`
    );

    // 4. Listen on WS for the leaderboard event while advancing through the target over
    const targetCycle = board.match.cycleNumber;
    const ws = await openSocket();
    let wsLeaderboardEvent: LeaderboardWsFrame | null = null;

    const wsLeaderboardPromise = new Promise<LeaderboardWsFrame>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error('Timed out waiting for WS leaderboard event after over completion'));
        }, 15_000);

        ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString()) as Partial<LeaderboardWsFrame>;
            if (
                msg.type === 'leaderboard' &&
                msg.cycleNumber === targetCycle &&
                msg.innings === target.innings &&
                msg.overNumber === target.over
            ) {
                wsLeaderboardEvent = msg as LeaderboardWsFrame;
                clearTimeout(timer);
                resolve(wsLeaderboardEvent);
            }
        });
    });

    try {
        let checkedMidOverLock = false;
        let targetOverCompleted = false;
        let lastSimBall: SimulateResponse['ball'] | null = null;

        for (let step = 0; step < 25; step++) {
            if (wsLeaderboardEvent) {
                targetOverCompleted = true;
                break;
            }

            const sim = await simulateDot(adminToken);
            lastSimBall = sim.ball;

            const reachedTargetOver =
                sim.ball.innings === target.innings && sim.ball.overNumber >= target.over;
            const movedPastTargetOver =
                sim.ball.innings > target.innings ||
                (sim.ball.innings === target.innings && sim.ball.overNumber > target.over);

            if (reachedTargetOver && !checkedMidOverLock) {
                const lateRes = await postPrediction(fanLate.token, {
                    innings: target.innings,
                    over: target.over,
                    bucket: '0-5',
                });
                if (lateRes.status !== 409) {
                    throw new Error(
                        `Expected 409 once target over started, got ${lateRes.status}`
                    );
                }
                checkedMidOverLock = true;
                console.log('3/5 Real-time over-start lock (409 after ball 1) PASSED');
            }

            if (
                (sim.ball.innings === target.innings &&
                    sim.ball.overNumber === target.over &&
                    sim.overCompleted) ||
                movedPastTargetOver
            ) {
                targetOverCompleted = true;
                break;
            }
        }

        if (!targetOverCompleted && !wsLeaderboardEvent) {
            throw new Error(
                `Did not complete Inn${target.innings} Ov${target.over} within 25 deliveries (last ball: ${JSON.stringify(lastSimBall)})`
            );
        }

        const wsEvent = await wsLeaderboardPromise;
        console.log(
            `4/5 Live WS leaderboard event PASSED (Inn${wsEvent.innings} Ov${wsEvent.overNumber}: ${wsEvent.runsInOver} runs -> bucket "${wsEvent.actualBucket}", scored=${wsEvent.scoredCount})`
        );

        // 5. Verify exact 10 / 3 / 0 points on REST GET /api/matches/demo/leaderboard
        const lbRes = await fetch(`${BASE_URL}/api/matches/demo/leaderboard`, {
            headers: { Authorization: `Bearer ${fanLow.token}` },
        });
        if (!lbRes.ok) throw new Error(`GET leaderboard failed: ${lbRes.status}`);
        const lbData = (await lbRes.json()) as {
            leaderboard: LeaderboardEntry[];
            myPredictions: Array<{ over: number; bucket: Bucket; pointsAwarded: number | null }>;
        };

        const byId = new Map(lbData.leaderboard.map((e) => [e.userId, e]));
        const checks: Array<[string, string, Bucket]> = [
            ['fanLow', fanLow.userId, '0-5'],
            ['fanMid', fanMid.userId, '6-10'],
            ['fanHigh', fanHigh.userId, '11+'],
        ];

        for (const [label, userId, bucket] of checks) {
            const entry = byId.get(userId);
            const want = expectedPoints(bucket, wsEvent.actualBucket);
            if (!entry || entry.points !== want) {
                throw new Error(
                    `Expected ${label} (${bucket}) to score ${want} pts for actual "${wsEvent.actualBucket}", got ${entry?.points ?? 'missing'}`
                );
            }
        }

        const myPred = lbData.myPredictions.find((p) => p.over === target.over);
        if (!myPred || myPred.pointsAwarded !== expectedPoints('0-5', wsEvent.actualBucket)) {
            throw new Error(`myPredictions missing scored record for over ${target.over}`);
        }

        console.log(
            `5/5 REST leaderboard & scoring (10/3/0) PASSED — actual="${wsEvent.actualBucket}": Low=${byId.get(fanLow.userId)?.points}pts, Mid=${byId.get(fanMid.userId)?.points}pts, High=${byId.get(fanHigh.userId)?.points}pts`
        );
    } finally {
        ws.close();
    }
}

main().catch((err) => {
    console.error('verification FAILED:', err);
    process.exit(1);
});