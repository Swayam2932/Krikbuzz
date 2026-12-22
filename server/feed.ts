import { applyBall, buildState, currentInnings, emptyState, scoreOf, type MatchState } from "../shared/scoring";
import type { Fixture } from "../shared/simulator";
import { TEAMS } from "../shared/teams";
import type { Ball, CommentarySource, MatchInfo, Upcoming } from "../shared/types";
import type { Db } from "./db";

export interface MatchRow {
  id: string;
  home: string;
  away: string;
  overs: number;
  loop: boolean;
  running: boolean;
}

interface BallRow {
  data: Ball;
  commentary: string | null;
  commentary_source: CommentarySource | null;
}

/** A catch-up longer than this is cut to the most recent balls, and the client is told. */
export const MAX_REPLAY = 5000;

const fromRow = (r: BallRow): Ball => ({
  ...r.data,
  commentary: r.commentary,
  commentarySource: r.commentary_source,
});

/**
 * One match as this instance knows it: the balls of this round and the last one, and the score
 * computed from them. The database is the source of truth. This is a cache that is never ahead of it.
 */
export class MatchFeed {
  balls: Ball[] = [];
  state: MatchState = emptyState();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private db: Db,
    public match: MatchRow,
  ) {}

  get fixture(): Fixture {
    return this.match;
  }

  get lastSeq() {
    return this.balls.at(-1)?.seq ?? 0;
  }

  get firstSeq() {
    return this.balls[0]?.seq ?? 1;
  }

  async load() {
    const rows = await this.db.query<BallRow>(
      `SELECT data, commentary, commentary_source FROM balls
       WHERE match_id = $1 AND round >= (SELECT coalesce(max(round), 1) - 1 FROM balls WHERE match_id = $1)
       ORDER BY seq`,
      [this.match.id],
    );
    this.balls = rows.map(fromRow);
    this.state = buildState(this.balls);
  }

  async readAfter(since: number, before = Number.MAX_SAFE_INTEGER): Promise<Ball[]> {
    const rows = await this.db.query<BallRow>(
      `SELECT data, commentary, commentary_source FROM balls
       WHERE match_id = $1 AND seq > $2 AND seq < $3 ORDER BY seq DESC LIMIT $4`,
      [this.match.id, since, Math.min(before, 2_147_483_647), MAX_REPLAY],
    );
    return rows.map(fromRow).reverse();
  }

  /** Every ball after `since`. A first visit (since = 0) starts at the previous round, not at the dawn of time. */
  async ballsAfter(since: number): Promise<Ball[]> {
    if (since <= 0 || since >= this.firstSeq - 1) return this.cachedAfter(since);
    const older = await this.readAfter(since, this.firstSeq);
    return [...older, ...this.cachedAfter(older.at(-1)?.seq ?? since)];
  }

  cachedAfter(since: number): Ball[] {
    const first = this.balls[0]?.seq;
    if (first === undefined || since >= this.lastSeq) return [];
    return this.balls.slice(Math.max(0, since - first + 1));
  }

  /**
   * Takes a ball that is already stored. Calls `deliver` once for each new ball, in seq order.
   * If a ball never reached this instance, it is read from the database first.
   */
  receive(ball: Ball, deliver: (b: Ball) => void): Promise<void> {
    if (ball.seq === this.lastSeq + 1) {
      this.append(ball);
      deliver(ball);
      return Promise.resolve();
    }
    const run = async () => {
      if (ball.seq <= this.lastSeq) return;
      const missing = ball.seq > this.lastSeq + 1 ? await this.readAfter(this.lastSeq, ball.seq) : [];
      for (const b of [...missing, ball]) {
        if (b.seq <= this.lastSeq) continue;
        this.append(b);
        deliver(b);
      }
    };
    this.queue = this.queue.then(run, run);
    return this.queue as Promise<void>;
  }

  private append(ball: Ball) {
    if (ball.round !== this.state.round) this.balls = this.balls.filter((b) => b.round >= ball.round - 1);
    this.balls.push(ball);
    applyBall(this.state, ball);
  }

  setCommentary(seq: number, text: string, source: CommentarySource) {
    const ball = this.balls[seq - this.firstSeq];
    if (ball?.seq === seq) Object.assign(ball, { commentary: text, commentarySource: source });
  }

  /** The over being bowled now, or the last one bowled when the players are between overs. */
  private startedOver(): number {
    return currentInnings(this.state)?.overRuns.length ?? 0;
  }

  /** The next over nobody has bowled a ball of. */
  nextPrediction(): Upcoming | null {
    const { state, match } = this;
    if (state.complete) return match.loop ? { round: state.round + 1, innings: 1, over: 1 } : null;
    const inn = currentInnings(state);
    if (!inn) return { round: state.round, innings: 1, over: 1 };
    if (!inn.closed && this.startedOver() < match.overs) {
      return { round: state.round, innings: inn.number, over: this.startedOver() + 1 };
    }
    return inn.number === 1 ? { round: state.round, innings: 2, over: 1 } : null;
  }

  /**
   * Finds the round for a requested over, or says why it is closed. The over after next is allowed
   * too, so a prediction sent just as an over starts is still for an over nobody has seen.
   */
  resolveOver(innings: number, over: number): { round: number } | { closed: "started" | "too_early" | "no_such_over" } {
    if (over > this.match.overs) return { closed: "no_such_over" };
    const next = this.nextPrediction();
    if (!next) return { closed: "started" };
    if (innings < next.innings || (innings === next.innings && over < next.over)) return { closed: "started" };
    if (innings === next.innings) return over <= next.over + 1 ? { round: next.round } : { closed: "too_early" };
    return over === 1 ? { round: next.round } : { closed: "too_early" };
  }

  info(viewers: number): MatchInfo {
    const { state, match } = this;
    const inn = currentInnings(state);
    const team = (code: string) => ({ code, name: TEAMS[code]!.name });
    const roundStart = this.balls.find((b) => b.round === state.round)?.seq ?? this.lastSeq + 1;
    return {
      id: match.id,
      title: `${TEAMS[match.home]!.name} v ${TEAMS[match.away]!.name}`,
      home: team(match.home),
      away: team(match.away),
      overs: match.overs,
      loop: match.loop,
      status: match.loop || match.running ? "live" : state.complete ? "complete" : "scheduled",
      round: state.round,
      roundStartSeq: roundStart,
      lastSeq: this.lastSeq,
      innings: inn?.number ?? 1,
      batting: inn?.batting ?? null,
      score: inn ? scoreOf(inn) : null,
      firstInnings: state.innings.length === 2 ? scoreOf(state.innings[0]!) : null,
      result: state.result,
      viewers,
      nextPrediction: this.nextPrediction(),
    };
  }
}
