import http, { IncomingMessage } from 'http';
import { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import { AppError } from '../../utils/errors';
import { getBallsSince, getMatchMeta } from '../cricket/match.service';
import { WsBallEvent, WsServerEvent } from './ws.types';
import { markMatchActive } from '../ai/commentary.service';

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_BUFFER_EVENTS = 500;
const MAX_BUFFERED_BYTES = 1_000_000; // 1 MB backpressure guard for stalled mobile clients

interface ClientState {
    ws: WebSocket;
    matchId: string;
    mode: 'buffering' | 'live';
    buffer: WsServerEvent[];
    lastSentBallSeq: number;
    isAlive: boolean;
}

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
    if (!socket.destroyed) {
        socket.write(
            `HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`
        );
        socket.destroy();
    }
}

export class WebSocketHub {
    private readonly wss: WebSocketServer;
    private readonly rooms = new Map<string, Set<ClientState>>();
    private heartbeatTimer: NodeJS.Timeout | null = null;
    private attachedServer: http.Server | null = null;

    constructor() {
        this.wss = new WebSocketServer({ noServer: true });
    }

    attach(server: http.Server): void {
        if (this.attachedServer) return;
        this.attachedServer = server;

        server.on('upgrade', (req, socket, head) => {
            void this.handleUpgrade(req, socket, head);
        });

        this.heartbeatTimer = setInterval(() => {
            this.runHeartbeat();
        }, HEARTBEAT_INTERVAL_MS);
        this.heartbeatTimer.unref();

        console.log('[WS] Native WebSocket hub attached at /ws');
    }

    private async handleUpgrade(
        req: IncomingMessage,
        socket: Duplex,
        head: Buffer
    ): Promise<void> {
        let url: URL;
        try {
            url = new URL(req.url ?? '', `http://${req.headers.host ?? 'localhost'}`);
        } catch {
            rejectUpgrade(socket, 400, 'Bad Request');
            return;
        }

        if (url.pathname !== '/ws') {
            rejectUpgrade(socket, 404, 'Not Found');
            return;
        }

        const matchId = url.searchParams.get('matchId')?.trim();
        if (!matchId) {
            rejectUpgrade(socket, 400, 'Bad Request');
            return;
        }

        const sinceRaw = url.searchParams.get('since');
        let sinceSeq: number | null = null;

        if (sinceRaw !== null && sinceRaw.trim() !== '') {
            if (!/^\d+$/.test(sinceRaw.trim())) {
                rejectUpgrade(socket, 400, 'Bad Request');
                return;
            }
            sinceSeq = Number(sinceRaw.trim());
        }

        try {
            await getMatchMeta(matchId);
        } catch (err) {
            if (err instanceof AppError && err.statusCode === 404) {
                rejectUpgrade(socket, 404, 'Not Found');
            } else {
                console.error('[WS] Failed validating match during upgrade:', err);
                rejectUpgrade(socket, 500, 'Internal Server Error');
            }
            return;
        }

        if (socket.destroyed) return;

        this.wss.handleUpgrade(req, socket, head, (ws) => {
            this.onConnection(ws, matchId, sinceSeq);
        });
    }

    private onConnection(
        ws: WebSocket,
        matchId: string,
        sinceSeq: number | null
    ): void {
        const needsCatchUp = sinceSeq !== null;

        // Phase 1: Register socket immediately BEFORE any async DB query
        const client: ClientState = {
            ws,
            matchId,
            mode: needsCatchUp ? 'buffering' : 'live',
            buffer: [],
            lastSentBallSeq: sinceSeq ?? 0,
            isAlive: true,
        };

        this.addClient(client);
        markMatchActive(matchId);

        ws.on('pong', () => {
            client.isAlive = true;
        });

        ws.on('close', () => {
            this.removeClient(client);
        });

        ws.on('error', (err) => {
            console.error(`[WS] Socket error on match "${matchId}":`, err.message);
            this.removeClient(client);
        });

        // Clients are receive-only; ignore unexpected inbound frames safely
        ws.on('message', () => {
            client.isAlive = true;
        });

        if (needsCatchUp) {
            void this.runCatchUp(client, sinceSeq);
        }
    }

    private async runCatchUp(client: ClientState, sinceSeq: number): Promise<void> {
        try {
            // Phase 2: Query PostgreSQL for all missed deliveries in ascending seq order
            const missedBalls = await getBallsSince(client.matchId, sinceSeq);

            if (client.ws.readyState !== WebSocket.OPEN) {
                this.removeClient(client);
                return;
            }

            for (const ball of missedBalls) {
                if (ball.seq <= client.lastSentBallSeq) {
                    continue;
                }
                const frame: WsBallEvent = {
                    type: 'ball',
                    matchId: client.matchId,
                    seq: ball.seq,
                    cycleNumber: ball.cycleNumber,
                    ball,
                };
                if (!this.sendRaw(client, JSON.stringify(frame))) {
                    return;
                }
                client.lastSentBallSeq = ball.seq;
            }

            // Phase 3: Synchronously drain buffered live events & drop any duplicates
            const queued = client.buffer;
            client.buffer = [];

            for (const event of queued) {
                if (event.type === 'ball') {
                    if (event.seq <= client.lastSentBallSeq) {
                        continue;
                    }
                    if (!this.sendRaw(client, JSON.stringify(event))) {
                        return;
                    }
                    client.lastSentBallSeq = event.seq;
                } else {
                    if (!this.sendRaw(client, JSON.stringify(event))) {
                        return;
                    }
                }
            }

            // Phase 4: Flip to direct live forwarding
            client.mode = 'live';
        } catch (err) {
            console.error(`[WS] Catch-up failed for match "${client.matchId}":`, err);
            this.removeClient(client);
            if (client.ws.readyState === WebSocket.OPEN) {
                client.ws.close(1011, 'Catch-up error');
            }
        }
    }

    broadcastToMatch(matchId: string, event: WsServerEvent): void {
        const room = this.rooms.get(matchId);
        if (!room || room.size === 0) return;

        // Serialize once for all live sockets in this match room
        let serialized: string | null = null;

        for (const client of room) {
            if (client.ws.readyState !== WebSocket.OPEN) {
                this.removeClient(client);
                continue;
            }

            if (client.mode === 'buffering') {
                if (client.buffer.length >= MAX_BUFFER_EVENTS) {
                    this.removeClient(client);
                    client.ws.close(1008, 'Catch-up buffer overflow');
                    continue;
                }
                client.buffer.push(event);
                continue;
            }

            if (event.type === 'ball') {
                if (event.seq <= client.lastSentBallSeq) {
                    continue;
                }
                client.lastSentBallSeq = event.seq;
            }

            if (serialized === null) {
                serialized = JSON.stringify(event);
            }

            this.sendRaw(client, serialized);
        }
    }

    getMatchSubscriberCount(matchId: string): number {
        return this.rooms.get(matchId)?.size ?? 0;
    }

    getTotalConnections(): number {
        let total = 0;
        for (const room of this.rooms.values()) {
            total += room.size;
        }
        return total;
    }

    async close(): Promise<void> {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }

        for (const room of this.rooms.values()) {
            for (const client of room) {
                try {
                    client.ws.close(1001, 'Server shutting down');
                } catch {
                    client.ws.terminate();
                }
            }
        }
        this.rooms.clear();

        await new Promise<void>((resolve) => {
            this.wss.close(() => resolve());
        });
        console.log('[WS] WebSocket hub closed');
    }

    private addClient(client: ClientState): void {
        let room = this.rooms.get(client.matchId);
        if (!room) {
            room = new Set();
            this.rooms.set(client.matchId, room);
        }
        room.add(client);
    }

    private removeClient(client: ClientState): void {
        const room = this.rooms.get(client.matchId);
        if (!room) return;
        room.delete(client);
        if (room.size === 0) {
            this.rooms.delete(client.matchId);
        }
    }

    private sendRaw(client: ClientState, payload: string): boolean {
        if (client.ws.readyState !== WebSocket.OPEN) {
            this.removeClient(client);
            return false;
        }

        if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
            console.warn(`[WS] Terminating slow consumer on match "${client.matchId}"`);
            this.removeClient(client);
            client.ws.terminate();
            return false;
        }

        try {
            client.ws.send(payload);
            return true;
        } catch (err) {
            console.error(`[WS] Send failed on match "${client.matchId}":`, err);
            this.removeClient(client);
            client.ws.terminate();
            return false;
        }
    }

    private runHeartbeat(): void {
        for (const [matchId, room] of this.rooms.entries()) {
            if (room.size > 0) {
                markMatchActive(matchId);
            }

            for (const client of room) {
                if (!client.isAlive) {
                    this.removeClient(client);
                    client.ws.terminate();
                    continue;
                }
                client.isAlive = false;
                try {
                    client.ws.ping();
                } catch {
                    this.removeClient(client);
                    client.ws.terminate();
                }
            }
        }
    }
}

export const wsHub = new WebSocketHub();