import { randomUUID } from "node:crypto";
import { bucketFor, currentInnings } from "../shared/scoring";
import { nextReplayBall } from "../shared/replay";
import { nextBall } from "../shared/simulator";
import { TEAMS } from "../shared/teams";
import type { Ball, CatchUp, InningsSummary, ServerMessage } from "../shared/types";
import { Commentator } from "./ai/commentary";
import type { Llm } from "./ai/llm";
import { catchUp, summarise } from "./ai/summary";
import { localBus, redisBus, type Bus } from "./bus";
import { config } from "./config";
import type { Db } from "./db";
import { MatchFeed, type MatchRow } from "./feed";
import { Hub } from "./hub";
import { leaderboard, settle } from "./predictions";
import type { Push } from "./push";
import { REPLAYS } from "./replays";

const LEASE_SECONDS = 6;
/** Fans who ask within this time share one answer, so a crowd costs two AI calls a minute. */
const CATCH_UP_MS = 30_000;

const SEED: Omit<MatchRow, "running">[] = [
  { id: "demo", home: "MUM", away: "CHE", overs: 20, loop: true },
  { id: "del-kol", home: "DEL", away: "KOL", overs: 20, loop: false },
];

/** Replays run beside the demo all day, so they go slower than it and keep their balls for less time. */
const REPLAY_PACE = 1.8;
const REPLAY_RETENTION_HOURS = 12;
/** Time to read the result before a replay starts again. Shorter than the silence that makes a browser reconnect. */
const REPLAY_BREAK_MS = 9000;

/**
 * Runs the matches. Every instance can serve fans, but only the one holding the lease bowls.
 * If that instance dies, another takes the lease within a few seconds and carries on from the stored balls.
 */
export class Game {
  readonly feeds = new Map<string, MatchFeed>();
  readonly hub: Hub;
  bus!: Bus;
  leader = false;
  private commentator: Commentator;
  private readonly instance = randomUUID();
  private leaseUntil = 0;
  private timers: NodeJS.Timeout[] = [];
  private bowling = new Map<string, NodeJS.Timeout>();
  private locks = new Map<string, Promise<unknown>>();
  private stopped = false;
  private replaysAdded = false;
  private caughtUp = new Map<string, { until: number; innings: string; answer: Promise<CatchUp> }>();

  constructor(
    private db: Db,
    private llm: Llm,
    private push: Push | null,
    private intervalMs = config.ballIntervalMs,
  ) {
    this.hub = new Hub((id) => this.feeds.get(id));
    this.commentator = new Commentator(
      db,
      llm,
      (id) => this.hub.viewers(id) > 0,
      (matchId, line) => this.bus.publish(matchId, { type: "commentary", ballSeq: line.seq, text: line.text, source: line.source }),
    );
  }

  async start() {
    const handler = (matchId: string, message: ServerMessage) => this.handle(matchId, message);
    this.bus = config.redisUrl ? await redisBus(config.redisUrl, handler) : localBus(handler);
    for (const m of SEED) {
      await this.db.query(
        `INSERT INTO matches (id, home, away, overs, loop, running) VALUES ($1, $2, $3, $4, $5, $5) ON CONFLICT DO NOTHING`,
        [m.id, m.home, m.away, m.overs, m.loop],
      );
    }
    await this.commentator.load();
    await this.refresh();
    this.every(2000, () => this.refresh());
    this.every(700, () => this.follow());
    this.every(3_600_000, () => this.prune());
  }

  private every(ms: number, task: () => Promise<void>) {
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || this.stopped) return;
      busy = true;
      await task().catch((err: Error) => console.error("[game]", err.message));
      busy = false;
    }, ms);
    this.timers.push(timer);
  }

  private async loadMatches() {
    const rows = await this.db.query<MatchRow>("SELECT id, home, away, overs, loop, running FROM matches ORDER BY created_at, id");
    for (const row of rows) {
      // Another version of the server may have added a match that this one knows nothing about.
      if (!(TEAMS[row.home] && TEAMS[row.away]) && !REPLAYS.some((r) => r.id === row.id)) continue;
      const feed = this.feeds.get(row.id);
      if (feed) feed.match = row;
      else {
        const created = new MatchFeed(this.db, row);
        await created.load();
        this.feeds.set(row.id, created);
      }
    }
  }

  /** Done by the instance that bowls, because during a deploy the old one may not know these matches. */
  private async addReplays() {
    for (const r of REPLAYS)
      await this.db.query(
        "INSERT INTO matches (id, home, away, overs, loop, running) VALUES ($1, $2, $3, $4, true, true) ON CONFLICT DO NOTHING",
        [r.id, r.teams[0].code, r.teams[1].code, r.overs],
      );
    await this.loadMatches();
  }

  /** Renews or takes the lease, and picks up matches that were added or started elsewhere. */
  private async refresh() {
    await this.loadMatches();
    const wasLeader = this.leader;
    try {
      const held = await this.db.query(
        `INSERT INTO leases (name, holder, expires_at) VALUES ('simulator', $1, now() + interval '${LEASE_SECONDS} seconds')
         ON CONFLICT (name) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
         WHERE leases.holder = excluded.holder OR leases.expires_at < now() RETURNING holder`,
        [this.instance],
      );
      this.leader = held.length > 0;
      if (this.leader) this.leaseUntil = Date.now() + LEASE_SECONDS * 1000;
    } catch (err) {
      this.leader = this.leader && Date.now() < this.leaseUntil;
      throw err;
    }
    if (this.leader && !this.replaysAdded) {
      // Tried again on the next refresh if it fails. The demo must not wait for it.
      this.replaysAdded = await this.addReplays().then(() => true, (err: Error) => (console.error("[game] replays:", err.message), false));
    }
    if (this.leader && !wasLeader) {
      console.log("[game] this instance is now bowling");
      for (const feed of this.feeds.values()) {
        await this.sync(feed);
        await settle(this.db, feed.match.id);
      }
    }
    if (this.leader) for (const feed of this.feeds.values()) if (feed.match.running) this.schedule(feed, 0);
  }

  /** Without Redis, an instance that is not bowling reads new balls from the database. */
  private async follow() {
    if (this.leader || this.bus.shared) return;
    for (const feed of this.feeds.values()) if (feed.match.running) await this.sync(feed);
  }

  private async sync(feed: MatchFeed) {
    for (const ball of await feed.readAfter(feed.lastSeq)) await this.receive(feed, ball);
  }

  private receive(feed: MatchFeed, ball: Ball) {
    return feed.receive(ball, (b) => this.hub.broadcast(feed.match.id, b));
  }

  private handle(matchId: string, message: ServerMessage) {
    const feed = this.feeds.get(matchId);
    if (!feed) return;
    if (message.type === "ball") {
      this.receive(feed, message).catch((err: Error) => console.error("[game] receive:", err.message));
      return;
    }
    if (message.type === "commentary") feed.setCommentary(message.ballSeq, message.text, message.source);
    this.hub.broadcast(matchId, message);
  }

  private schedule(feed: MatchFeed, delay: number) {
    const id = feed.match.id;
    if (this.bowling.has(id)) return;
    const loop = async () => {
      const started = Date.now();
      let wait = this.intervalMs * (feed.replay ? REPLAY_PACE : 1);
      try {
        const ball = await this.bowl(feed);
        if (feed.replay && ball?.matchEnd) wait = Math.max(wait, REPLAY_BREAK_MS);
      } catch (err) {
        console.error("[game] ball not stored, retrying:", (err as Error).message);
        wait = 500;
      }
      if (this.stopped || !this.leader || !feed.match.running) return void this.bowling.delete(id);
      this.bowling.set(id, setTimeout(loop, Math.max(0, wait - (Date.now() - started))));
    };
    this.bowling.set(id, setTimeout(loop, delay));
  }

  /** Bowls one ball: store it first, then send it. A ball a fan has seen can always be replayed. */
  async bowl(feed: MatchFeed): Promise<Ball | null> {
    const id = feed.match.id;
    const run = async () => {
      if (feed.state.complete && !feed.match.loop) {
        feed.match.running = false;
        await this.db.query("UPDATE matches SET running = false WHERE id = $1", [id]);
        return null;
      }
      const ball = feed.replay ? nextReplayBall(feed.replay, feed.state, feed.played) : nextBall(feed.state, feed.fixture);
      const stored = await this.db.query(
        `INSERT INTO balls (match_id, seq, round, innings, over_no, over_end, data) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         ON CONFLICT DO NOTHING RETURNING seq`,
        [id, ball.seq, ball.round, ball.innings, ball.over, ball.overEnd, JSON.stringify(ball)],
      );
      if (!stored.length) {
        // Another instance bowled this seq first. Take its ball instead.
        await this.sync(feed);
        return null;
      }
      await this.receive(feed, ball);
      if (this.bus.shared) this.bus.publish(id, ball);
      void this.afterBall(feed, ball).catch((err: Error) => console.error("[game] after ball:", err.message));
      return ball;
    };
    const previous = this.locks.get(id) ?? Promise.resolve();
    const next = previous.then(run, run);
    this.locks.set(id, next.catch(() => {}));
    return next;
  }

  /** Everything a ball causes. None of it can delay the next ball. */
  private async afterBall(feed: MatchFeed, ball: Ball) {
    const id = feed.match.id;
    // Copied now, because the next ball may start a new innings or a new round.
    const finished = ball.inningsEnd ? structuredClone(feed.state) : null;
    const runs = feed.state.innings.find((i) => i.number === ball.innings)?.overRuns[ball.over - 1] ?? 0;
    this.commentator.add(ball);
    if (ball.wicket) void this.push?.wicket(ball).catch((err: Error) => console.error("[push]", err.message));

    if (ball.overEnd) {
      await settle(this.db, id);
      const { round, innings, over } = ball;
      this.bus.publish(id, { type: "over_result", round, innings, over, runs, bucket: bucketFor(runs) });
      const { entries } = await leaderboard(this.db, id, round);
      this.bus.publish(id, { type: "leaderboard", round, entries: entries.slice(0, 20) });
    }
    if (ball.result) {
      await this.db.query("INSERT INTO results (match_id, round, result) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [id, ball.round, ball.result]);
    }
    if (finished) {
      // Replays end an innings many times a day. The model words a summary only if someone is there to read it.
      const llm = feed.replay && !this.hub.viewers(id) ? null : this.llm;
      const summary = await summarise(llm, finished, ball.innings);
      await this.db.query("INSERT INTO summaries (match_id, round, innings, data) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT DO NOTHING", [
        id,
        ball.round,
        ball.innings,
        JSON.stringify(summary),
      ]);
      this.bus.publish(id, { type: "summary", summary });
    }
  }

  async summaries(matchId: string, round: number, withLastRound = true): Promise<InningsSummary[]> {
    const rows = await this.db.query<{ data: InningsSummary }>(
      "SELECT data FROM summaries WHERE match_id = $1 AND round >= $2 ORDER BY round, innings",
      [matchId, withLastRound ? round - 1 : round],
    );
    return rows.map((r) => r.data);
  }

  /** What a fan who has just arrived missed. Null before the first ball. */
  async catchUp(feed: MatchFeed): Promise<CatchUp | null> {
    if (!feed.state.innings.length) return null;
    // A new innings, a finished one or a new match always gets a new answer.
    const innings = `${feed.state.round}:${feed.state.innings.length}:${currentInnings(feed.state)!.closed}`;
    const saved = this.caughtUp.get(feed.match.id);
    if (saved && saved.until > Date.now() && saved.innings === innings) return saved.answer;
    // Copied now, because balls keep coming while the model writes.
    const answer = catchUp(this.llm, structuredClone(feed.state), feed.match.overs);
    this.caughtUp.set(feed.match.id, { until: Date.now() + CATCH_UP_MS, innings, answer });
    return answer;
  }

  async setRunning(feed: MatchFeed, running: boolean) {
    await this.db.query("UPDATE matches SET running = $2 WHERE id = $1", [feed.match.id, running]);
    feed.match.running = running;
    if (running && this.leader) this.schedule(feed, 0);
  }

  private async prune() {
    if (!this.leader) return;
    for (const feed of this.feeds.values()) {
      await this.db.query(
        "DELETE FROM balls WHERE match_id = $1 AND round < $2 AND created_at < now() - make_interval(hours => $3::int)",
        [feed.match.id, feed.state.round - 1, feed.replay ? Math.min(REPLAY_RETENTION_HOURS, config.ballRetentionHours) : config.ballRetentionHours],
      );
    }
    await this.db.query("DELETE FROM chat_messages WHERE created_at < now() - interval '7 days'");
  }

  async stop() {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    for (const t of this.bowling.values()) clearTimeout(t);
    this.commentator.stop();
    await Promise.all(this.locks.values());
    // Hand over at once, so another instance does not have to wait for the lease to run out.
    await this.db.query("DELETE FROM leases WHERE holder = $1", [this.instance]).catch(() => {});
    this.hub.close();
    await this.bus.close();
  }
}
