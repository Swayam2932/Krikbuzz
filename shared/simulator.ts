import { currentInnings, formatOvers, runRate, type InningsState, type MatchState } from "./scoring";
import { TEAMS, type Player, type Team } from "./teams";
import type { Ball, WicketKind } from "./types";

export interface Fixture {
  id: string;
  home: string;
  away: string;
  overs: number;
}

type Rng = () => number;

/** Shots by outcome, with the part of the ground each one goes to. */
const SHOTS: Record<"dot" | "run" | "four" | "six", [shot: string, zone: string][]> = {
  dot: [
    ["defended", "back to the bowler"],
    ["played and missed", "through to the keeper"],
    ["drive", "straight to cover"],
    ["cut", "straight to point"],
    ["left alone", "through to the keeper"],
    ["pushed", "to mid-on"],
  ],
  run: [
    ["push", "long-on"],
    ["flick", "deep square leg"],
    ["glide", "third man"],
    ["drive", "deep cover"],
    ["cut", "deep point"],
    ["pull", "deep midwicket"],
    ["sweep", "fine leg"],
  ],
  four: [
    ["cover drive", "extra cover"],
    ["straight drive", "long-off"],
    ["cut", "point"],
    ["pull", "midwicket"],
    ["flick", "square leg"],
    ["edge", "third man"],
    ["sweep", "fine leg"],
  ],
  six: [
    ["lofted drive", "long-off"],
    ["slog sweep", "deep midwicket"],
    ["pull", "deep square leg"],
    ["pick-up shot", "fine leg"],
    ["straight hit", "over the bowler's head"],
    ["inside-out drive", "extra cover"],
  ],
};

const PACE_LENGTHS = ["yorker", "full", "good length", "good length", "back of a length", "short", "slower ball"];
const SPIN_LENGTHS = ["full", "good length", "good length", "short", "googly", "arm ball"];

const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;

function pickWeighted<T>(rng: Rng, items: [T, number][]): T {
  let r = rng() * items.reduce((sum, [, w]) => sum + w, 0);
  for (const [item, w] of items) if ((r -= w) < 0) return item;
  return items.at(-1)![0];
}

const player = (team: Team, name: string): Player => team.players.find((p) => p.name === name)!;

/** No bowler bowls two overs in a row, and none bowls more than a fifth of the innings. */
function chooseBowler(rng: Rng, team: Team, inn: InningsState | null, overs: number): Player {
  const max = Math.ceil(overs / 5);
  const bowled = (p: Player) => Math.ceil((inn?.bowlers.find((b) => b.name === p.name)?.legalBalls ?? 0) / 6);
  const attack = team.players.filter((p) => p.bowl);
  const free = attack.filter((p) => p.name !== inn?.bowler && bowled(p) < max);
  // Bowlers with the most overs left go first, so the last overs always have someone available.
  const most = Math.max(...free.map((p) => max - bowled(p)));
  const pool = free.filter((p) => max - bowled(p) >= most - 1);
  return pickWeighted(rng, pool.map((p) => [p, p.bowl! ** 3]));
}

/**
 * Works out the next delivery from the state alone, so a restarted server carries on from the
 * stored balls. Returns the ball without applying it.
 */
export function nextBall(state: MatchState, fixture: Fixture, rng: Rng = Math.random, now = new Date()): Ball {
  let round = state.round;
  let inn = currentInnings(state);
  if (state.complete) {
    round += 1;
    inn = null;
  }
  const home = TEAMS[fixture.home]!;
  const away = TEAMS[fixture.away]!;
  const first = round % 2 === 1 ? home : away;
  const second = first === home ? away : home;

  let number: 1 | 2 = 1;
  let target: number | null = null;
  if (inn?.closed) {
    number = 2;
    target = inn.runs + 1;
    inn = null;
  } else if (inn) {
    number = inn.number;
    target = inn.target;
  }
  const batting = number === 1 ? first : second;
  const bowling = number === 1 ? second : first;

  const legalBefore = inn?.legalBalls ?? 0;
  const wicketsBefore = inn?.wickets ?? 0;
  const runsBefore = inn?.runs ?? 0;
  const overLimit = fixture.overs * 6;
  const strikerName = inn?.striker ?? batting.players[0]!.name;
  const nonStrikerName = inn?.nonStriker ?? batting.players[1]!.name;
  const midOver = inn && (legalBefore % 6 !== 0 || (inn.overRuns.length > legalBefore / 6 && inn.bowler));
  const bowler = midOver ? player(bowling, inn!.bowler!) : chooseBowler(rng, bowling, inn, fixture.overs);
  const striker = player(batting, strikerName);
  const freeHit = inn?.freeHit ?? false;

  // How hard the batters go: powerplay and death overs, or the rate a chase needs.
  const progress = legalBefore / overLimit;
  let intent = progress < 0.3 ? 0.55 : progress > 0.75 ? 0.9 : 0.42;
  if (target !== null) {
    const need = ((target - runsBefore) * 6) / Math.max(1, overLimit - legalBefore);
    intent = Math.min(1, Math.max(0.25, need / 12));
  }
  intent *= 1 - 0.035 * wicketsBefore;
  const edge = striker.bat - bowler.bowl! * 0.55;

  const outcome = pickWeighted(rng, [
    ["dot", 0.36 - 0.16 * edge - 0.08 * intent],
    ["one", 0.36],
    ["two", 0.065],
    ["three", 0.006],
    ["four", Math.max(0.02, 0.05 + 0.1 * edge + 0.07 * intent)],
    ["six", Math.max(0.006, 0.01 + 0.05 * edge + 0.07 * intent)],
    ["wicket", Math.max(0.02, 0.05 - 0.06 * edge + 0.035 * intent)],
    ["wide", 0.032],
    ["noball", 0.006],
    ["bye", 0.006],
    ["legbye", 0.014],
  ] as [string, number][]);

  let batRuns = 0;
  let extras = 0;
  let extraType: Ball["extraType"] = null;
  let boundary: Ball["boundary"] = null;
  let wicket: Ball["wicket"] = null;
  let [shot, zone] = pick(rng, SHOTS.dot);
  const length = pick(rng, bowler.pace ? PACE_LENGTHS : SPIN_LENGTHS);

  const hit = (runs: number) => {
    batRuns = runs;
    if (runs === 4 || runs === 6) boundary = runs;
    [shot, zone] = pick(rng, runs === 6 ? SHOTS.six : runs === 4 ? SHOTS.four : runs === 0 ? SHOTS.dot : SHOTS.run);
  };

  switch (outcome) {
    case "one":
      hit(1);
      break;
    case "two":
      hit(2);
      break;
    case "three":
      hit(3);
      break;
    case "four":
      hit(4);
      break;
    case "six":
      hit(6);
      break;
    case "wide":
      extraType = "wide";
      extras = pickWeighted(rng, [[1, 90], [2, 6], [5, 4]]);
      [shot, zone] = ["left alone", extras === 5 ? "past the keeper to the rope" : "down the leg side"];
      break;
    case "noball":
      extraType = "noball";
      extras = 1;
      hit(pickWeighted(rng, [[0, 4], [1, 4], [4, 2], [6, 1]]));
      break;
    case "bye":
    case "legbye":
      extraType = outcome;
      extras = pickWeighted(rng, [[1, 85], [2, 5], [4, 10]]);
      [shot, zone] = [outcome === "bye" ? "played and missed" : "off the pads", "fine leg"];
      break;
    case "wicket": {
      const kind: WicketKind = freeHit
        ? "run out"
        : pickWeighted(rng, [["caught", 58], ["bowled", 18], ["lbw", 12], ["run out", 6], ["stumped", bowler.pace ? 0 : 8]]);
      const keeper = bowling.players.find((p) => p.keeper)!.name;
      const other = pick(rng, bowling.players.filter((p) => p !== bowler && !p.keeper)).name;
      [shot, zone] = {
        caught: pick(rng, [["mistimed pull", "deep midwicket"], ["edge", "behind the wicket"], ["lofted drive", "long-off"], ["leading edge", "cover"]]),
        bowled: pick(rng, [["missed drive", "into the stumps"], ["inside edge", "onto the stumps"]]),
        lbw: pick(rng, [["missed flick", "on the front pad"], ["missed sweep", "on the pad"]]),
        "run out": pick(rng, [["push", "short cover"], ["flick", "midwicket"]]),
        stumped: ["missed charge", "through to the keeper"],
      }[kind] as [string, string];
      const behind = kind === "stumped" || zone === "behind the wicket";
      const fielder = kind === "bowled" || kind === "lbw" ? null : behind ? keeper : other;
      wicket = {
        kind,
        player: strikerName,
        fielder,
        next: batting.players[wicketsBefore + 2]?.name ?? null,
      };
      break;
    }
    default:
      hit(0);
  }

  const legal = extraType !== "wide" && extraType !== "noball";
  const runs = batRuns + extras;
  const legalAfter = legalBefore + (legal ? 1 : 0);
  const runsAfter = runsBefore + runs;
  const wicketsAfter = wicketsBefore + (wicket ? 1 : 0);
  const chased = target !== null && runsAfter >= target;
  const inningsEnd = legalAfter >= overLimit || wicketsAfter >= 10 || chased;
  const matchEnd = inningsEnd && number === 2;

  let result: string | null = null;
  if (matchEnd) {
    if (chased) result = `${batting.name} won by ${plural(10 - wicketsAfter, "wicket")}`;
    else if (runsAfter === target! - 1) result = "Match tied";
    else result = `${bowling.name} won by ${plural(target! - 1 - runsAfter, "run")}`;
  }

  return {
    type: "ball",
    matchId: fixture.id,
    seq: state.lastSeq + 1,
    round,
    innings: number,
    over: Math.floor(legalBefore / 6) + 1,
    ball: (legalBefore % 6) + 1,
    batting: batting.code,
    bowling: bowling.code,
    striker: strikerName,
    nonStriker: nonStrikerName,
    bowler: bowler.name,
    runs,
    batRuns,
    extras,
    extraType,
    legal,
    boundary,
    freeHit,
    wicket,
    shot,
    zone,
    length,
    score: {
      runs: runsAfter,
      wickets: wicketsAfter,
      overs: formatOvers(legalAfter),
      runRate: runRate(runsAfter, legalAfter),
      target,
    },
    overEnd: (legal && legalAfter % 6 === 0) || inningsEnd,
    inningsEnd,
    matchEnd,
    result,
    at: now.toISOString(),
    commentary: null,
    commentarySource: null,
  };
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The plain description of a ball. It needs no AI and is always true. */
export function factLine(b: Ball): string {
  const bowlerTo = `${b.bowler} to ${b.striker}`;
  if (b.wicket) {
    const w = b.wicket;
    const how =
      w.kind === "caught"
        ? `caught by ${w.fielder}`
        : w.kind === "run out"
          ? `run out by ${w.fielder}`
          : w.kind === "stumped"
            ? `stumped by ${w.fielder}`
            : w.kind;
    return `${bowlerTo}, OUT. ${w.player} is ${how}.`;
  }
  if (b.extraType === "wide") return `${bowlerTo}, ${b.runs === 1 ? "wide" : `${b.runs} wides`}.`;
  if (b.extraType === "noball") return `${bowlerTo}, no-ball, ${plural(b.runs, "run")} in all. Free hit next.`;
  if (b.extraType) return `${bowlerTo}, ${plural(b.runs, b.extraType === "bye" ? "bye" : "leg-bye")}.`;
  if (!b.shot) return `${bowlerTo}, ${b.boundary === 6 ? "SIX" : b.boundary ? "FOUR" : b.runs ? plural(b.runs, "run") : "no run"}.`;
  if (b.boundary) return `${bowlerTo}, ${b.boundary === 6 ? "SIX" : "FOUR"}. ${cap(b.shot)}, ${b.zone}.`;
  if (b.runs === 0) return `${bowlerTo}, no run. ${cap(b.shot)}, ${b.zone}.`;
  return `${bowlerTo}, ${plural(b.runs, "run")}. ${cap(b.shot)} to ${b.zone}.`;
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

