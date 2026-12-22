import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { ServerMessage } from "../shared/types";
import type { MatchFeed } from "./feed";

interface Client {
  ws: WebSocket;
  alive: boolean;
  /** False while missed balls are still being sent. Live balls wait until it is true. */
  live: boolean;
  lastSeq: number;
}

/** A client this far behind is dropped. It reconnects and catches up from its last seq. */
const MAX_BUFFERED = 2 * 1024 * 1024;

/** Sends every event of a match to every connected fan of that match. */
export class Hub {
  private rooms = new Map<string, Set<Client>>();
  private wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  private timers: NodeJS.Timeout[] = [];
  private announced = new Map<string, number>();

  constructor(
    private getFeed: (matchId: string) => MatchFeed | undefined,
    private onJoin: (matchId: string) => void = () => {},
  ) {
    this.timers.push(setInterval(() => this.heartbeat(), 25_000), setInterval(() => this.announce(), 2_000));
    for (const t of this.timers) t.unref();
  }

  viewers(matchId: string) {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const matchId = url.searchParams.get("matchId") ?? "";
    const rawSince = url.searchParams.get("since");
    const feed = this.getFeed(matchId);
    const since = rawSince === null || rawSince === "" ? null : Number(rawSince);
    if (url.pathname !== "/ws" || !feed || (since !== null && !(Number.isInteger(since) && since >= 0))) {
      const status = url.pathname === "/ws" && feed ? "400 Bad Request" : "404 Not Found";
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => void this.join(ws, feed, since));
  }

  private async join(ws: WebSocket, feed: MatchFeed, since: number | null) {
    const matchId = feed.match.id;
    const client: Client = { ws, alive: true, live: false, lastSeq: Math.min(since ?? feed.lastSeq, feed.lastSeq) };
    const room = this.rooms.get(matchId) ?? new Set();
    this.rooms.set(matchId, room.add(client));
    ws.on("pong", () => (client.alive = true));
    ws.on("error", () => ws.terminate());
    ws.on("close", () => room.delete(client));
    this.onJoin(matchId);

    try {
      const missed = await feed.ballsAfter(client.lastSeq);
      const from = missed[0]?.seq ?? feed.lastSeq + 1;
      this.send(client, {
        type: "hello",
        matchId,
        lastSeq: feed.lastSeq,
        replayFrom: from,
        truncated: client.lastSeq > 0 && from > client.lastSeq + 1,
        viewers: this.viewers(matchId),
      });
      for (const ball of missed) this.send(client, ball);
      client.lastSeq = missed.at(-1)?.seq ?? client.lastSeq;
      // Balls bowled while the database was being read. From here to `live` nothing else can run,
      // so no ball can slip between the replay and the live feed.
      for (const ball of feed.cachedAfter(client.lastSeq)) {
        this.send(client, ball);
        client.lastSeq = ball.seq;
      }
      client.live = true;
    } catch (err) {
      console.error("[hub] replay failed:", (err as Error).message);
      ws.close(1011, "replay failed");
    }
  }

  private send(client: Client, message: ServerMessage) {
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify(message));
  }

  broadcast(matchId: string, message: ServerMessage) {
    const room = this.rooms.get(matchId);
    if (!room?.size) return;
    const data = JSON.stringify(message);
    for (const client of room) {
      if (message.type === "ball") {
        if (!client.live || message.seq <= client.lastSeq) continue;
        client.lastSeq = message.seq;
      }
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.ws.bufferedAmount > MAX_BUFFERED) client.ws.terminate();
      else client.ws.send(data);
    }
  }

  private announce() {
    for (const [matchId, room] of this.rooms) {
      if (this.announced.get(matchId) === room.size) continue;
      this.announced.set(matchId, room.size);
      this.broadcast(matchId, { type: "presence", viewers: room.size });
    }
  }

  private heartbeat() {
    for (const room of this.rooms.values()) {
      for (const client of room) {
        if (!client.alive) client.ws.terminate();
        client.alive = false;
        if (client.ws.readyState === WebSocket.OPEN) client.ws.ping();
      }
    }
  }

  close() {
    for (const t of this.timers) clearInterval(t);
    // 1012 tells the browser the server is restarting, so it reconnects at once.
    for (const room of this.rooms.values()) for (const { ws } of room) ws.close(1012, "restarting");
    this.wss.close();
  }
}
