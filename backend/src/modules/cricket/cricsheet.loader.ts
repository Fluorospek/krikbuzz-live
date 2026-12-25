import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import {
    ExtraType,
    NormalizedDelivery,
    ReplayMatchData,
    WicketType,
} from './cricket.types';

const cricsheetWicketSchema = z.object({
    kind: z.string(),
    player_out: z.string(),
});

const cricsheetDeliverySchema = z.object({
    batter: z.string(),
    bowler: z.string(),
    non_striker: z.string(),
    runs: z.object({
        batter: z.number().int().min(0),
        extras: z.number().int().min(0),
        total: z.number().int().min(0),
    }),
    extras: z
        .object({
            wides: z.number().int().min(0).optional(),
            noballs: z.number().int().min(0).optional(),
            byes: z.number().int().min(0).optional(),
            legbyes: z.number().int().min(0).optional(),
            penalty: z.number().int().min(0).optional(),
        })
        .optional(),
    wickets: z.array(cricsheetWicketSchema).optional(),
});

const cricsheetOverSchema = z.object({
    over: z.number().int().min(0),
    deliveries: z.array(cricsheetDeliverySchema),
});

const cricsheetInningsSchema = z.object({
    team: z.string(),
    overs: z.array(cricsheetOverSchema),
    super_over: z.boolean().optional(),
});

const cricsheetFileSchema = z.object({
    info: z.object({
        teams: z.array(z.string()).min(2),
        overs: z.number().int().min(1).max(50).optional(),
        venue: z.string().optional(),
        dates: z.array(z.string()).optional(),
        event: z
            .object({
                name: z.string().optional(),
            })
            .optional(),
    }),
    innings: z.array(cricsheetInningsSchema).min(1),
});

type RawExtras = z.infer<typeof cricsheetDeliverySchema>['extras'];

function normalizeExtra(
    extras: RawExtras,
    runsExtras: number
): { extraType: ExtraType | null; isLegal: boolean } {
    if (!extras) {
        return { extraType: null, isLegal: true };
    }
    if ((extras.wides ?? 0) > 0) {
        return { extraType: 'wide', isLegal: false };
    }
    if ((extras.noballs ?? 0) > 0) {
        return { extraType: 'noball', isLegal: false };
    }
    if ((extras.legbyes ?? 0) > 0) {
        return { extraType: 'legbye', isLegal: true };
    }
    if ((extras.byes ?? 0) > 0) {
        return { extraType: 'bye', isLegal: true };
    }
    if (runsExtras > 0) {
        return { extraType: 'bye', isLegal: true };
    }
    return { extraType: null, isLegal: true };
}

function normalizeWicketKind(kind: string): WicketType | null {
    const k = kind.trim().toLowerCase();
    if (k === 'retired hurt') return null;
    if (k === 'bowled' || k === 'hit wicket') return 'bowled';
    if (k === 'caught' || k === 'caught and bowled') return 'caught';
    if (k === 'lbw') return 'lbw';
    if (k === 'stumped') return 'stumped';
    if (k === 'run out' || k === 'obstructing the field' || k === 'retired out') {
        return 'runout';
    }
    return 'caught';
}

const DEFAULT_DEMO_PATH = path.resolve(__dirname, '../../data/demo-match.json');

let cachedDemoReplay: ReplayMatchData | null = null;

export function loadCricsheetMatch(filePath: string = DEFAULT_DEMO_PATH): ReplayMatchData {
    if (!fs.existsSync(filePath)) {
        throw new Error(
            `Cricsheet replay file not found at ${filePath}. Download a completed 2-innings T20 JSON from cricsheet.org and save it to server/src/data/demo-match.json.`
        );
    }

    const rawJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const parsed = cricsheetFileSchema.parse(rawJson);

    const [teamA, teamB] = parsed.info.teams;
    const oversLimit = parsed.info.overs ?? 20;

    const regularInnings = parsed.innings
        .filter((inn) => !inn.super_over)
        .slice(0, 2);

    if (regularInnings.length === 0) {
        throw new Error('Cricsheet file contains no regular innings.');
    }

    const battingFirst = regularInnings[0].team;
    const bowlingFirst = battingFirst === teamA ? teamB : teamA;

    const deliveries: NormalizedDelivery[] = [];
    let innings1DeliveryCount = 0;
    let innings2DeliveryCount = 0;

    regularInnings.forEach((inn, idx) => {
        const inningsNum = (idx + 1) as 1 | 2;
        const battingTeam = inn.team;
        const bowlingTeam = battingTeam === teamA ? teamB : teamA;

        for (const overObj of inn.overs) {
            const overNumber = overObj.over + 1;
            let legalBallsInOver = 0;

            for (const d of overObj.deliveries) {
                const runsBatter = Math.min(6, Math.max(0, d.runs.batter));
                const runsExtras = Math.min(5, Math.max(0, d.runs.extras));
                const { extraType, isLegal } = normalizeExtra(d.extras, runsExtras);

                if (isLegal) {
                    legalBallsInOver = Math.min(6, legalBallsInOver + 1);
                }

                let isWicket = false;
                let wicketType: WicketType | null = null;
                let dismissedBatter: string | null = null;

                if (d.wickets && d.wickets.length > 0) {
                    for (const w of d.wickets) {
                        const mapped = normalizeWicketKind(w.kind);
                        if (mapped) {
                            isWicket = true;
                            wicketType = mapped;
                            dismissedBatter = w.player_out;
                            break;
                        }
                    }
                }

                deliveries.push({
                    replayIndex: deliveries.length,
                    innings: inningsNum,
                    overNumber,
                    ballInOver: legalBallsInOver,
                    battingTeam,
                    bowlingTeam,
                    striker: d.batter,
                    nonStriker: d.non_striker,
                    bowler: d.bowler,
                    runsBatter,
                    runsExtras,
                    runsTotal: runsBatter + runsExtras,
                    extraType,
                    isLegal,
                    isWicket,
                    wicketType,
                    dismissedBatter,
                });

                if (inningsNum === 1) {
                    innings1DeliveryCount += 1;
                } else {
                    innings2DeliveryCount += 1;
                }
            }
        }
    });

    const eventPrefix = parsed.info.event?.name ? `${parsed.info.event.name}: ` : '';
    const title = `${eventPrefix}${teamA} vs ${teamB}`;

    return {
        title,
        teamA,
        teamB,
        oversLimit,
        battingFirst,
        bowlingFirst,
        venue: parsed.info.venue ?? null,
        matchDate: parsed.info.dates?.[0] ?? null,
        deliveries,
        innings1DeliveryCount,
        innings2DeliveryCount,
    };
}

export function getDemoReplay(): ReplayMatchData {
    if (!cachedDemoReplay) {
        cachedDemoReplay = loadCricsheetMatch();
    }
    return cachedDemoReplay;
}