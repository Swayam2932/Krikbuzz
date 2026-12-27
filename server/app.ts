import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { BUCKETS, type ChatMessage } from "../shared/types";
import { ask } from "./ai/ask";
import { createLlm, type Llm } from "./ai/llm";
import { moderate, wordlistBlocks } from "./ai/moderation";
import { accountRoutes } from "./account";
import { archiveRoutes } from "./archive";
import { Auth } from "./auth";
import type { Db } from "./db";
import { HttpError, parse } from "./errors";
import type { MatchFeed } from "./feed";
import { Game } from "./game";
import { pollRoutes } from "./polls";
import { leaderboard, myPredictions, predict } from "./predictions";
import { Push } from "./push";

export const CHAT_LIMIT = { messages: 5, windowMs: 10_000 };

const Email = z.string().trim().toLowerCase().max(200).pipe(z.email());
const Signup = z.object({ email: Email, password: z.string().min(8).max(200), name: z.string().trim().min(1).max(40) });
const Login = z.object({ email: Email, password: z.string().min(1).max(200) });
const PredictionBody = z.object({
  innings: z.coerce.number().pipe(z.union([z.literal(1), z.literal(2)])),
  over: z.coerce.number().int().min(1).max(50),
  bucket: z.enum(BUCKETS as [(typeof BUCKETS)[number], ...typeof BUCKETS]),
});
const Since = z.coerce.number().int().min(0).max(2_147_483_647).default(0);
const Simulate = z.object({ action: z.enum(["start", "stop"]).default("start"), balls: z.coerce.number().int().min(0).max(60).default(0) });
const Subscription = z.object({
  matchId: z.string().max(60),
  subscription: z.object({ endpoint: z.url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }),
});

export async function createApp(db: Db, options: { llm?: Llm; intervalMs?: number } = {}) {
  const llm = options.llm ?? createLlm();
  const auth = await Auth.create(db);
  const push = await Push.create(db);
  const game = new Game(db, llm, push, options.intervalMs);
  await game.start();

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    });
    next();
  });
  app.use(express.json({ limit: "10kb" }));

  const feedOf = (req: Request): MatchFeed => {
    const feed = game.feeds.get(String(req.params.id));
    if (!feed) throw new HttpError(404, "no_such_match", "There is no match with this id.");
    return feed;
  };
  const limit = async (key: string, count: number, windowMs: number, message: string) => {
    if (!(await game.bus.allow(key, count, windowMs))) throw new HttpError(429, "slow_down", message, Math.ceil(windowMs / 1000));
  };

  const api = express.Router();

  api.get("/health", (_req, res) => void res.json({ status: "ok" }));
  api.get("/status", (_req, res) => {
    const demo = game.feeds.get("demo")!;
    res.json({ now: Date.now(), bowling: game.leader, redis: game.bus.shared, lastSeq: demo.lastSeq, viewers: game.hub.viewers("demo"), ai: llm.status() });
  });

  api.post("/auth/signup", async (req, res) => {
    const body = parse(Signup, req.body);
    await limit(`signup:${req.ip}`, 200, 3_600_000, "Too many new accounts from this network. Try again later.");
    // The name shows in chat and on the leaderboard. Only the word list runs here, so signing up never waits for a model.
    if (wordlistBlocks(body.name)) throw new HttpError(422, "blocked", "Please choose a different name.");
    res.status(201).json(await auth.signup(body.email, body.password, body.name));
  });
  api.post("/auth/login", async (req, res) => {
    const body = parse(Login, req.body);
    await limit(`login:${req.ip}:${body.email}`, 20, 600_000, "Too many attempts. Wait a few minutes and try again.");
    res.json(await auth.login(body.email, body.password));
  });
  api.get("/auth/me", auth.required, (req, res) => void res.json({ user: req.user }));

  api.get("/matches", (_req, res) => {
    res.json({ matches: [...game.feeds.values()].map((f) => f.info(game.hub.viewers(f.match.id))) });
  });
  api.get("/matches/:id", async (req, res) => {
    const feed = feedOf(req);
    res.json({ match: feed.info(game.hub.viewers(feed.match.id)), summaries: await game.summaries(feed.match.id, feed.state.round, !feed.replay) });
  });
  api.get("/matches/:id/balls", async (req, res) => {
    const feed = feedOf(req);
    const since = parse(Since, req.query.since === "" ? 0 : (req.query.since ?? 0));
    const balls = await feed.ballsAfter(since);
    res.json({ balls, lastSeq: feed.lastSeq, truncated: since > 0 && balls.length > 0 && balls[0]!.seq > since + 1 });
  });

  api.post("/matches/:id/predictions", auth.required, async (req, res) => {
    const feed = feedOf(req);
    const prediction = await predict(db, feed, req.user!.id, parse(PredictionBody, req.body));
    res.status(201).json({ prediction });
  });
  api.get("/matches/:id/predictions/me", auth.required, async (req, res) => {
    res.json({ predictions: await myPredictions(db, feedOf(req).match.id, req.user!.id) });
  });
  api.get("/matches/:id/leaderboard", auth.optional, async (req, res) => {
    const feed = feedOf(req);
    const round = req.query.scope === "round" ? feed.state.round : null;
    const { entries, me } = await leaderboard(db, feed.match.id, round, req.user?.id ?? null);
    res.json({ leaderboard: entries, me, round });
  });

  api.get("/matches/:id/chat", async (req, res) => {
    const rows = await db.query<Omit<ChatMessage, "at"> & { at: Date }>(
      `SELECT c.id, c.user_id AS "userId", u.name, c.text, c.created_at AS at
       FROM chat_messages c JOIN users u ON u.id = c.user_id WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT 50`,
      [feedOf(req).match.id],
    );
    res.json({ messages: rows.reverse() });
  });
  api.post("/matches/:id/chat", auth.required, async (req, res) => {
    const feed = feedOf(req);
    const { text } = parse(z.object({ text: z.string().trim().min(1).max(300) }), req.body);
    const user = req.user!;
    await limit(`chat:${user.id}`, CHAT_LIMIT.messages, CHAT_LIMIT.windowMs, "You can send 5 messages every 10 seconds. Wait a moment.");
    const verdict = await moderate(llm, text);
    if (!verdict.allowed) throw new HttpError(422, "blocked", "That message was not posted because it looks abusive. Keep it about the cricket.");
    const [row] = await db.query<{ id: number; at: Date }>(
      "INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, created_at AS at",
      [feed.match.id, user.id, text],
    );
    const message: ChatMessage = { id: row!.id, userId: user.id, name: user.name, text, at: new Date(row!.at).toISOString() };
    game.bus.publish(feed.match.id, { type: "chat", message });
    res.status(201).json({ message });
  });

  api.post("/matches/:id/ask", auth.optional, async (req, res) => {
    const feed = feedOf(req);
    const { question } = parse(z.object({ question: z.string().trim().min(2).max(300) }), req.body);
    await limit(`ask:${req.user?.id ?? req.ip}`, 20, 60_000, "That is a lot of questions. Wait a minute and ask again.");
    const [previous] = await db.query<{ result: string }>(
      "SELECT result FROM results WHERE match_id = $1 AND round < $2 ORDER BY round DESC LIMIT 1",
      [feed.match.id, feed.state.round],
    );
    res.json(await ask(llm, question, {
      match: feed.match,
      state: feed.state,
      lastBall: feed.balls.at(-1) ?? null,
      balls: feed.balls,
      // A replay's last round had the same result as this one will, so it would give the ending away.
      previousResult: feed.replay ? null : (previous?.result ?? null),
    }));
  });

  api.get("/matches/:id/catch-up", async (req, res) => {
    const feed = feedOf(req);
    await limit(`catch-up:${req.ip}`, 30, 60_000, "You just asked. Wait a minute and try again.");
    const answer = await game.catchUp(feed);
    if (!answer) throw new HttpError(409, "not_started", "The match has not started yet, so you have not missed anything.");
    res.set("Cache-Control", "no-store").json(answer);
  });

  /** Starts or stops a match, and can bowl extra balls right away. The demo cannot be stopped. */
  api.post("/matches/:id/simulate", auth.admin, async (req, res) => {
    const feed = feedOf(req);
    const { action, balls } = parse(Simulate, req.body);
    if (action === "stop" && feed.match.loop) throw new HttpError(409, "always_live", "This match is always on.");
    if (feed.state.complete && !feed.match.loop) throw new HttpError(409, "match_over", "This match is over.");
    await game.setRunning(feed, action === "start");
    let bowled = 0;
    for (let i = 0; i < balls; i++) if (await game.bowl(feed)) bowled += 1;
    res.json({ running: feed.match.running, bowled, lastSeq: feed.lastSeq });
  });

  api.get("/push/key", (_req, res) => void res.json({ key: push.publicKey }));
  api.post("/push/subscribe", async (req, res) => {
    const { matchId, subscription } = parse(Subscription, req.body);
    if (!game.feeds.has(matchId)) throw new HttpError(404, "no_such_match", "There is no match with this id.");
    await limit(`push:${req.ip}`, 20, 600_000, "Too many attempts. Wait a few minutes.");
    res.status(201).json(await push.subscribe(matchId, subscription));
  });
  api.post("/push/unsubscribe", async (req, res) => {
    await push.unsubscribe(parse(z.object({ endpoint: z.string().max(1000) }), req.body).endpoint);
    res.json({ ok: true });
  });

  api.use("/account", auth.required, accountRoutes(db, auth, llm, (key) => limit(key, 10, 600_000, "Too many attempts. Wait a few minutes and try again.")));

  const archive = archiveRoutes();
  api.use("/polls", pollRoutes(db, archive.recent, auth.optional, auth.required, (key) => limit(key, 40, 60_000, "That is a lot of votes. Wait a minute and try again.")));
  api.use(archive.router);

  api.use((_req, _res) => {
    throw new HttpError(404, "not_found", "There is nothing at this address.");
  });
  app.use("/api", api);

  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
  if (existsSync(publicDir)) {
    app.use("/assets", express.static(path.join(publicDir, "assets"), { immutable: true, maxAge: "1y" }));
    app.use(express.static(publicDir, { setHeaders: (res) => void res.set("Cache-Control", "no-cache") }));
    app.get("/{*path}", (_req, res) => res.set("Cache-Control", "no-cache").sendFile(path.join(publicDir, "index.html")));
  }

  app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      if (err.retryAfter) res.set("Retry-After", String(err.retryAfter));
      return void res.status(err.status).json({ error: err.message, code: err.code });
    }
    if (err.status && err.status < 500) return void res.status(err.status).json({ error: "The request could not be read.", code: "bad_request" });
    console.error("[api]", err);
    res.status(500).json({ error: "Something went wrong on our side. Try again.", code: "server_error" });
  });

  const server = createServer(app);
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    game.hub.upgrade(req, socket, head);
  });

  return {
    server,
    game,
    recent: archive.recent,
    async close() {
      archive.recent.stop();
      server.close();
      await game.stop();
      server.closeAllConnections();
    },
  };
}
