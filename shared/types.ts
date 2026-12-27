export type Bucket = "0-5" | "6-10" | "11+";
export const BUCKETS: Bucket[] = ["0-5", "6-10", "11+"];

export type ExtraType = "wide" | "noball" | "bye" | "legbye";
export type WicketKind = "bowled" | "caught" | "lbw" | "run out" | "stumped";

export interface Score {
  runs: number;
  wickets: number;
  /** Cricket notation, legal balls only: "4.3" is 4 overs and 3 balls. */
  overs: string;
  runRate: number;
  target: number | null;
}

/** One delivery. This is both the stored record and the WebSocket message. */
export interface Ball {
  type: "ball";
  matchId: string;
  /** Increases by exactly 1 per delivery for the life of the match id. */
  seq: number;
  /** The demo match loops forever; each full match played is one round. */
  round: number;
  innings: 1 | 2;
  /** Over number, counted from 1. */
  over: number;
  /** Ball number in the over, 1 to 6. Wides and no-balls repeat the number. */
  ball: number;
  batting: string;
  bowling: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  /** All runs from the delivery, including extras. */
  runs: number;
  batRuns: number;
  extras: number;
  extraType: ExtraType | null;
  legal: boolean;
  boundary: 4 | 6 | null;
  freeHit: boolean;
  wicket: { kind: WicketKind; player: string; fielder: string | null; next: string | null } | null;
  shot: string;
  zone: string;
  length: string;
  score: Score;
  overEnd: boolean;
  inningsEnd: boolean;
  matchEnd: boolean;
  result: string | null;
  at: string;
  commentary: string | null;
  commentarySource: CommentarySource | null;
  /** Who faces the next ball, when the runs alone do not say. Only on replays. */
  facing?: string;
}

/** live: written by the model for this ball. bank: model-written line reused for this kind of ball. facts: no AI. */
export type CommentarySource = "live" | "bank" | "facts";

export interface Upcoming {
  round: number;
  innings: 1 | 2;
  over: number;
}

/** Where and when a replayed match was really played. */
export interface ReplayInfo {
  title: string;
  date: string;
  venue: string;
  /** Its scorecard, at /api/results/:id. */
  resultId: string;
}

export interface MatchInfo {
  id: string;
  title: string;
  /** Set when this is a real match from the past, played again. Null for a simulated one. */
  replay: ReplayInfo | null;
  home: { code: string; name: string; players: string[] };
  away: { code: string; name: string; players: string[] };
  overs: number;
  loop: boolean;
  status: "scheduled" | "live" | "complete";
  round: number;
  /** First seq of the current round. Connect with since = roundStartSeq - 1 to get just this match. */
  roundStartSeq: number;
  lastSeq: number;
  innings: 1 | 2;
  batting: string | null;
  score: Score | null;
  firstInnings: Score | null;
  result: string | null;
  viewers: number;
  /** The next over that fans can predict, or null when none is open. */
  nextPrediction: Upcoming | null;
}

export interface ChatMessage {
  id: number;
  userId: string;
  name: string;
  text: string;
  at: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correct: number;
  predictions: number;
}

export interface Prediction {
  round: number;
  innings: 1 | 2;
  over: number;
  bucket: Bucket;
  /** Runs scored in the over, once it is finished. */
  runs: number | null;
  points: number | null;
  status: "open" | "scored" | "void";
}

export interface InningsSummary {
  round: number;
  innings: 1 | 2;
  headline: string;
  highlights: string[];
  source: "ai" | "facts";
}

/** The match so far, for a fan who has just arrived. `innings` and `overs` say up to which ball. */
export interface CatchUp {
  innings: 1 | 2;
  overs: string;
  headline: string;
  highlights: string[];
  source: "ai" | "facts";
}

export type ServerMessage =
  | Ball
  | { type: "hello"; matchId: string; lastSeq: number; replayFrom: number; truncated: boolean; viewers: number }
  | { type: "commentary"; ballSeq: number; text: string; source: CommentarySource }
  | { type: "chat"; message: ChatMessage }
  | { type: "over_result"; round: number; innings: 1 | 2; over: number; runs: number; bucket: Bucket }
  | { type: "leaderboard"; round: number; entries: LeaderboardEntry[] }
  | { type: "summary"; summary: InningsSummary }
  | { type: "presence"; viewers: number };

/** What GET /api/account returns. */
export interface Account {
  user: User;
  joined: string;
  stats: { predictions: number; exact: number; near: number; points: number; messages: number };
  predictions: Prediction[];
}
export interface User {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}
