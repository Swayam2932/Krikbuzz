import type { Ball, Bucket, Score, Upcoming } from "./types";

/**
 * The scorecard is always computed from the stored balls, never stored on its own.
 * The server and the browser both run this file, so they cannot disagree.
 */
export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: string | null;
}

export interface BowlerLine {
  name: string;
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
  extras: number;
}

export interface InningsState {
  number: 1 | 2;
  batting: string;
  bowling: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { wide: number; noball: number; bye: number; legbye: number };
  batters: BatterLine[];
  bowlers: BowlerLine[];
  striker: string | null;
  nonStriker: string | null;
  bowler: string | null;
  /** Runs per over. Index 0 is over 1. */
  overRuns: number[];
  fallOfWickets: { wicket: number; runs: number; overs: string; player: string; how: string }[];
  partnership: { runs: number; balls: number };
  target: number | null;
  freeHit: boolean;
  /** Runs charged to the bowler in the current over. Zero at the end of an over means a maiden. */
  overConceded: number;
  closed: boolean;
}

export interface MatchState {
  round: number;
  lastSeq: number;
  innings: InningsState[];
  complete: boolean;
  result: string | null;
}

export const emptyState = (round = 1): MatchState => ({
  round,
  lastSeq: 0,
  innings: [],
  complete: false,
  result: null,
});

export const formatOvers = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

export const runRate = (runs: number, legalBalls: number) =>
  legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;

export const strikeRate = (runs: number, balls: number) => (balls === 0 ? 0 : Math.round((runs * 1000) / balls) / 10);

export const bucketFor = (runs: number): Bucket => (runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+");

export const scoreOf = (i: InningsState): Score => ({
  runs: i.runs,
  wickets: i.wickets,
  overs: formatOvers(i.legalBalls),
  runRate: runRate(i.runs, i.legalBalls),
  target: i.target,
});

export const currentInnings = (s: MatchState): InningsState | null => s.innings.at(-1) ?? null;

export function describeWicket(w: NonNullable<Ball["wicket"]>, bowler: string): string {
  switch (w.kind) {
    case "caught":
      return w.fielder === bowler ? `c & b ${bowler}` : `c ${w.fielder} b ${bowler}`;
    case "stumped":
      return `st ${w.fielder} b ${bowler}`;
    case "run out":
      return `run out (${w.fielder})`;
    case "lbw":
      return `lbw b ${bowler}`;
    case "bowled":
      return `b ${bowler}`;
  }
}

function batter(i: InningsState, name: string): BatterLine {
  let line = i.batters.find((b) => b.name === name);
  if (!line) {
    line = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null };
    i.batters.push(line);
  }
  return line;
}

function bowlerLine(i: InningsState, name: string): BowlerLine {
  let line = i.bowlers.find((b) => b.name === name);
  if (!line) {
    line = { name, legalBalls: 0, maidens: 0, runs: 0, wickets: 0, extras: 0 };
    i.bowlers.push(line);
  }
  return line;
}

/** Runs charged to the bowler: everything except byes and leg-byes. */
const conceded = (b: Ball) => (b.extraType === "bye" || b.extraType === "legbye" ? 0 : b.runs);

/** Runs the batters physically ran, which decides who is on strike. */
const ran = (b: Ball) => (b.extraType === "wide" || b.extraType === "noball" ? b.runs - 1 : b.runs);

/** Applies one ball in place. Call it in seq order. A ball from a new round starts a fresh state. */
export function applyBall(state: MatchState, b: Ball): MatchState {
  if (b.round !== state.round) {
    Object.assign(state, emptyState(b.round));
  }
  let inn = state.innings.find((i) => i.number === b.innings);
  if (!inn) {
    inn = {
      number: b.innings,
      batting: b.batting,
      bowling: b.bowling,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      extras: { wide: 0, noball: 0, bye: 0, legbye: 0 },
      batters: [],
      bowlers: [],
      striker: b.striker,
      nonStriker: b.nonStriker,
      bowler: b.bowler,
      overRuns: [],
      fallOfWickets: [],
      partnership: { runs: 0, balls: 0 },
      target: b.score.target,
      freeHit: false,
      overConceded: 0,
      closed: false,
    };
    state.innings.push(inn);
  }

  const bat = batter(inn, b.striker);
  batter(inn, b.nonStriker);
  const bowl = bowlerLine(inn, b.bowler);
  inn.bowler = b.bowler;

  inn.runs += b.runs;
  inn.overRuns[b.over - 1] = (inn.overRuns[b.over - 1] ?? 0) + b.runs;
  if (b.extraType) inn.extras[b.extraType] += b.extras;

  bat.runs += b.batRuns;
  if (b.extraType !== "wide") bat.balls += 1;
  if (b.boundary === 4) bat.fours += 1;
  if (b.boundary === 6) bat.sixes += 1;

  bowl.runs += conceded(b);
  inn.overConceded += conceded(b);
  if (b.extraType === "wide" || b.extraType === "noball") bowl.extras += b.extras;
  if (b.legal) {
    inn.legalBalls += 1;
    bowl.legalBalls += 1;
  }

  inn.partnership.runs += b.runs;
  if (b.extraType !== "wide") inn.partnership.balls += 1;

  let striker: string | null = b.striker;
  let nonStriker: string | null = b.nonStriker;
  if (ran(b) % 2 === 1) [striker, nonStriker] = [nonStriker, striker];

  if (b.wicket) {
    inn.wickets += 1;
    if (b.wicket.kind !== "run out") bowl.wickets += 1;
    const how = describeWicket(b.wicket, b.bowler);
    batter(inn, b.wicket.player).out = how;
    inn.fallOfWickets.push({
      wicket: inn.wickets,
      runs: inn.runs,
      overs: formatOvers(inn.legalBalls),
      player: b.wicket.player,
      how,
    });
    inn.partnership = { runs: 0, balls: 0 };
    if (b.wicket.next) batter(inn, b.wicket.next);
    if (striker === b.wicket.player) striker = b.wicket.next;
    else nonStriker = b.wicket.next;
  }

  if (b.legal && inn.legalBalls % 6 === 0) {
    [striker, nonStriker] = [nonStriker, striker];
    if (inn.overConceded === 0) bowl.maidens += 1;
    inn.overConceded = 0;
  }
  // A no-ball gives a free hit, which carries over any extra that is not a legal ball.
  inn.freeHit = b.extraType === "noball" || (inn.freeHit && !b.legal);
  if (b.facing && b.facing === nonStriker) [striker, nonStriker] = [nonStriker, striker];
  inn.striker = striker;
  inn.nonStriker = nonStriker;
  inn.closed = b.inningsEnd;
  state.lastSeq = b.seq;
  if (b.matchEnd) {
    state.complete = true;
    state.result = b.result;
  }
  return state;
}

export function buildState(balls: Iterable<Ball>): MatchState {
  const state = emptyState();
  for (const b of balls) applyBall(state, b);
  return state;
}

/** The next over nobody has bowled a ball of, which is the one fans can predict. */
export function nextOver(state: MatchState, overs: number, loop: boolean): Upcoming | null {
  if (state.complete) return loop ? { round: state.round + 1, innings: 1, over: 1 } : null;
  const inn = currentInnings(state);
  if (!inn) return { round: state.round, innings: 1, over: 1 };
  const started = inn.overRuns.length;
  if (!inn.closed && started < overs) return { round: state.round, innings: inn.number, over: started + 1 };
  return inn.number === 1 ? { round: state.round, innings: 2, over: 1 } : null;
}
