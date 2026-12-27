import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import type { Ball, ServerMessage } from "../shared/types";
import type { Llm, LlmRequest } from "../server/ai/llm";
import { createApp } from "../server/app";
import { openDb } from "../server/db";

export const noLlm: Llm = { enabled: false, canSpend: () => false, backgroundGapMs: () => 0, json: async () => null, status: () => ({ providers: [], callsToday: 0 }) };

export const fakeLlm = (reply: (req: LlmRequest) => unknown): Llm => ({ ...noLlm, enabled: true, canSpend: () => true, json: async (req) => reply(req) });

/** A real server on a real (embedded) Postgres. By default balls are only bowled when a test asks. */
export async function startServer(options: { llm?: Llm; intervalMs?: number } = {}) {
  const db = await openDb("memory:");
  const app = await createApp(db, { llm: options.llm ?? noLlm, intervalMs: options.intervalMs ?? 3_600_000 });
  await new Promise<void>((done) => app.server.listen(0, done));
  const port = (app.server.address() as AddressInfo).port;
  const feed = app.game.feeds.get("demo")!;
  while (feed.lastSeq === 0) await sleep(10);

  const request = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await fetch(`http://localhost:${port}/api${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: (await res.json()) as any };
  };
  let users = 0;
  return {
    db,
    port,
    feed,
    game: app.game,
    recent: app.recent,
    get: (path: string, token?: string) => request("GET", path, undefined, token),
    post: (path: string, body?: unknown, token?: string) => request("POST", path, body, token),
    async fan(name = "Asha") {
      const res = await request("POST", "/auth/signup", { email: `fan${++users}@example.com`, password: "password123", name });
      return res.body.token as string;
    },
    async bowl(n = 1) {
      const balls: Ball[] = [];
      for (let i = 0; i < n; i++) balls.push((await app.game.bowl(feed))!);
      return balls;
    },
    async bowlUntil(done: (b: Ball) => boolean) {
      for (;;) {
        const ball = (await app.game.bowl(feed))!;
        if (done(ball)) return ball;
      }
    },
    async close() {
      await app.close();
      await db.close();
    },
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(read: () => T | Promise<T>, ms = 5000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(10);
  }
}

export async function connect(port: number, query: string) {
  const ws = new WebSocket(`ws://localhost:${port}/ws?${query}`);
  const messages: ServerMessage[] = [];
  ws.on("message", (raw) => messages.push(JSON.parse(String(raw))));
  await new Promise((done, fail) => ws.once("open", done).once("error", fail));
  return {
    ws,
    messages,
    balls: () => messages.filter((m): m is Ball => m.type === "ball"),
    seqs: () => messages.filter((m): m is Ball => m.type === "ball").map((m) => m.seq),
  };
}

export const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
