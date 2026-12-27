import { currentInnings, formatOvers, runRate, type MatchState } from "./scoring";
import type { Ball, ReplayInfo } from "./types";

/** One real delivery. The source has no shot, area or length, so a replay never states them. */
export interface ReplayBall {
  innings: 1 | 2;
  over: number;
  bowler: string;
  striker: string;
  nonStriker: string;
  batRuns: number;
  extras: number;
  extraType: Ball["extraType"];
  boundary: Ball["boundary"];
  wicket: Ball["wicket"];
}

/** A real match that is played again ball by ball. Built by scripts/replays.ts. */
export interface Replay {
  id: string;
  info: ReplayInfo;
  overs: number;
  /** The side that batted first comes first. Players are in the order of the team sheet. */
  teams: [ReplayTeam, ReplayTeam];
  result: string;
  balls: ReplayBall[];
}

export interface ReplayTeam {
  code: string;
  players: { name: string }[];
}

/**
 * The next real delivery. `played` is how many of this round are already stored, so a restarted
 * server carries on from the right one. After the last, the match starts again as a new round.
 */
export function nextReplayBall(replay: Replay, state: MatchState, played: number, now = new Date()): Ball {
  const again = state.complete || played >= replay.balls.length;
  const index = again ? 0 : played;
  const b = replay.balls[index]!;
  const following = replay.balls[index + 1];
  const last = again ? null : currentInnings(state);
  const inn = last?.number === b.innings ? last : null;
  const target = b.innings === 2 ? (inn?.target ?? last!.runs + 1) : null;
  const [first, second] = replay.teams;
  const legal = b.extraType !== "wide" && b.extraType !== "noball";
  const legalBefore = inn?.legalBalls ?? 0;
  const legalAfter = legalBefore + (legal ? 1 : 0);
  const runs = b.batRuns + b.extras;
  const total = (inn?.runs ?? 0) + runs;
  const inningsEnd = following?.innings !== b.innings;
  const matchEnd = !following;
  return {
    type: "ball",
    matchId: replay.id,
    seq: state.lastSeq + 1,
    round: again ? state.round + 1 : state.round,
    innings: b.innings,
    over: b.over,
    ball: (legalBefore % 6) + 1,
    batting: (b.innings === 1 ? first : second).code,
    bowling: (b.innings === 1 ? second : first).code,
    striker: b.striker,
    nonStriker: b.nonStriker,
    bowler: b.bowler,
    runs,
    batRuns: b.batRuns,
    extras: b.extras,
    extraType: b.extraType,
    legal,
    boundary: b.boundary,
    freeHit: inn?.freeHit ?? false,
    wicket: b.wicket,
    shot: "",
    zone: "",
    length: "",
    score: {
      runs: total,
      wickets: (inn?.wickets ?? 0) + (b.wicket ? 1 : 0),
      overs: formatOvers(legalAfter),
      runRate: runRate(total, legalAfter),
      target,
    },
    overEnd: (legal && legalAfter % 6 === 0) || inningsEnd,
    inningsEnd,
    matchEnd,
    result: matchEnd ? replay.result : null,
    // Who faces next is known here. After a catch, the batters may have crossed.
    ...(inningsEnd ? {} : { facing: following!.striker }),
    at: now.toISOString(),
    commentary: null,
    commentarySource: null,
  };
}
