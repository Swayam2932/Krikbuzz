import { useEffect, useState } from "react";
import { applyBall, buildState, emptyState, type MatchState } from "../../shared/scoring";
import type { Ball, InningsSummary, MatchInfo, ServerMessage } from "../../shared/types";
import { api, ApiError } from "./api";

export type Connection = "connecting" | "live" | "reconnecting" | "offline" | "missing";
type Listener = (m: ServerMessage) => void;

const STALE_MS = 12_000;
const KEEP_FROM_LAST_ROUND = 60;

/**
 * One match on this device. It connects, catches up from the last seq it has, and rebuilds the
 * score from the balls. The last scorecard is saved so it still opens without a network.
 */
export class Feed {
  match: MatchInfo | null = null;
  balls: Ball[] = [];
  state: MatchState = emptyState();
  summaries: InningsSummary[] = [];
  viewers = 0;
  connection: Connection = "connecting";
  savedAt: string | null = null;

  private ws: WebSocket | null = null;
  private attempts = 0;
  private lastHeard = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private listeners = new Set<Listener>();
  private frame = 0;
  private savedSeq = 0;
  private closed = false;

  constructor(
    readonly id: string,
    private changed: () => void,
  ) {
    this.restore();
    void this.connect();
    this.watchdog = setInterval(() => {
      if (this.connection === "live" && Date.now() - this.lastHeard > STALE_MS && this.match?.status === "live") this.ws?.close();
      this.save();
    }, 4000);
    addEventListener("online", this.retryNow);
    document.addEventListener("visibilitychange", this.retryNow);
  }
  private watchdog: ReturnType<typeof setInterval>;

  listen(fn: Listener) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private get lastSeq() {
    return this.balls.at(-1)?.seq ?? 0;
  }

  private get cacheKey() {
    return `kb:match:${this.id}`;
  }

  private restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(this.cacheKey) ?? "null");
      if (!saved) return;
      this.match = saved.match;
      this.balls = saved.balls;
      this.savedAt = saved.at;
      this.state = buildState(this.balls);
      this.savedSeq = this.lastSeq;
    } catch {
      localStorage.removeItem(this.cacheKey);
    }
  }

  private save() {
    if (!this.match || this.lastSeq === this.savedSeq) return;
    this.savedSeq = this.lastSeq;
    const balls = this.balls.filter((b) => b.round === this.state.round);
    try {
      localStorage.setItem(this.cacheKey, JSON.stringify({ match: this.match, balls, at: new Date().toISOString() }));
    } catch {
      // Storage is full or blocked. Live scores do not depend on it.
    }
  }

  private setConnection(c: Connection) {
    this.connection = c;
    this.render();
  }

  /** Groups updates that arrive together, such as a replay, into one render. */
  private render() {
    if (this.frame) return;
    this.frame = window.setTimeout(() => {
      this.frame = 0;
      if (!this.closed) this.changed();
    }, 16);
  }

  private retryNow = () => {
    if (document.visibilityState !== "visible" || this.ws || this.closed || this.connection === "missing") return;
    this.attempts = 0;
    for (const t of this.timers.splice(0)) clearTimeout(t);
    void this.connect();
  };

  private retry() {
    this.ws = null;
    if (this.closed) return;
    this.setConnection(navigator.onLine ? "reconnecting" : "offline");
    // Random spread, so a whole stadium does not reconnect in the same instant.
    const wait = Math.min(8000, 400 * 2 ** this.attempts++) * (0.5 + Math.random());
    this.timers = [setTimeout(() => void this.connect(), wait)];
  }

  private async connect() {
    try {
      const { match, summaries } = await api<{ match: MatchInfo; summaries: InningsSummary[] }>(`/matches/${this.id}`);
      if (this.closed || this.ws) return;
      this.match = match;
      this.summaries = summaries;
      this.viewers = match.viewers;
      // The saved copy is no use if it is from an older match, or from a server that was reset.
      if (this.state.round !== match.round || this.lastSeq > match.lastSeq || this.lastSeq < match.roundStartSeq - 1) {
        this.balls = [];
        this.state = emptyState(match.round);
      }
      const since = this.lastSeq || match.roundStartSeq - 1;
      const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/ws?matchId=${encodeURIComponent(this.id)}&since=${since}`);
      this.ws = ws;
      ws.onmessage = (e) => this.receive(JSON.parse(e.data));
      ws.onclose = () => this.ws === ws && this.retry();
    } catch (err) {
      if ((err as ApiError).status === 404) this.setConnection("missing");
      else this.retry();
    }
  }

  private receive(m: ServerMessage) {
    this.lastHeard = Date.now();
    switch (m.type) {
      case "hello":
        this.attempts = 0;
        this.viewers = m.viewers;
        this.connection = "live";
        break;
      case "ball":
        if (m.seq <= this.lastSeq) return;
        if (m.round !== this.state.round) this.balls = this.balls.slice(-KEEP_FROM_LAST_ROUND);
        this.balls = [...this.balls, m];
        applyBall(this.state, m);
        break;
      case "commentary":
        this.balls = this.balls.map((b) => (b.seq === m.ballSeq ? { ...b, commentary: m.text, commentarySource: m.source } : b));
        break;
      case "presence":
        this.viewers = m.viewers;
        break;
      case "summary":
        this.summaries = [...this.summaries.filter((s) => s.round >= m.summary.round - 1), m.summary];
        break;
    }
    for (const fn of this.listeners) fn(m);
    this.render();
  }

  close() {
    this.closed = true;
    clearInterval(this.watchdog);
    for (const t of this.timers) clearTimeout(t);
    removeEventListener("online", this.retryNow);
    document.removeEventListener("visibilitychange", this.retryNow);
    this.save();
    this.ws?.close();
  }
}

export function useFeed(id: string): Feed | null {
  const [current, setCurrent] = useState<{ feed: Feed } | null>(null);
  useEffect(() => {
    const feed: Feed = new Feed(id, () => setCurrent({ feed }));
    setCurrent({ feed });
    return () => feed.close();
  }, [id]);
  return current?.feed.id === id ? current.feed : null;
}
