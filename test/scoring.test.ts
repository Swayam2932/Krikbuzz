import { describe, expect, it } from "vitest";
import { applyBall, bucketFor, buildState, emptyState, formatOvers, runRate } from "../shared/scoring";
import { nextBall } from "../shared/simulator";
import type { Ball } from "../shared/types";

const fixture = { id: "t", home: "MUM", away: "CHE", overs: 20 };

/** mulberry32: a small seeded random generator, so a failure can be repeated. */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function playMatch(seed: number): Ball[] {
  const rng = seeded(seed);
  const state = emptyState();
  const balls: Ball[] = [];
  while (!state.complete) {
    const ball = nextBall(state, fixture, rng);
    balls.push(ball);
    applyBall(state, ball);
  }
  return balls;
}

const base: Ball = {
  type: "ball", matchId: "t", seq: 1, round: 1, innings: 1, over: 1, ball: 1, batting: "MUM", bowling: "CHE",
  striker: "A", nonStriker: "B", bowler: "X", runs: 0, batRuns: 0, extras: 0, extraType: null, legal: true, boundary: null,
  freeHit: false, wicket: null, shot: "", zone: "", length: "",
  score: { runs: 0, wickets: 0, overs: "0.1", runRate: 0, target: null },
  overEnd: false, inningsEnd: false, matchEnd: false, result: null, at: "", commentary: null, commentarySource: null,
};
const play = (...changes: Partial<Ball>[]) => buildState(changes.map((c, i) => ({ ...base, seq: i + 1, ...c }))).innings[0]!;

describe("scoring rules", () => {
  it("counts only legal balls in the overs", () => {
    const inn = play({}, { legal: false, extraType: "wide", extras: 1, runs: 1 }, { legal: false, extraType: "noball", extras: 1, runs: 1 }, {});
    expect(formatOvers(inn.legalBalls)).toBe("0.2");
    expect(inn.runs).toBe(2);
  });

  it("does not charge a wide to the batter's balls, but does charge a no-ball", () => {
    const inn = play({ legal: false, extraType: "wide", extras: 1, runs: 1 }, { legal: false, extraType: "noball", extras: 1, runs: 1 });
    expect(inn.batters[0]!.balls).toBe(1);
  });

  it("does not charge byes and leg-byes to the bowler", () => {
    const inn = play({ extraType: "bye", extras: 4, runs: 4 }, { extraType: "legbye", extras: 1, runs: 1 }, { batRuns: 2, runs: 2 });
    expect(inn.bowlers[0]!.runs).toBe(2);
    expect(inn.runs).toBe(7);
  });

  it("swaps the strike on odd runs and at the end of an over", () => {
    expect(play({ batRuns: 1, runs: 1 }).striker).toBe("B");
    expect(play({ batRuns: 2, runs: 2 }).striker).toBe("A");
    expect(play({ legal: false, extraType: "wide", extras: 1, runs: 1 }).striker).toBe("A");
    expect(play({ legal: false, extraType: "wide", extras: 2, runs: 2 }).striker).toBe("B");
    expect(play({}, {}, {}, {}, {}, {}).striker).toBe("B");
  });

  it("counts a maiden only when nothing is conceded", () => {
    expect(play({}, {}, {}, {}, {}, {}).bowlers[0]!.maidens).toBe(1);
    expect(play({}, {}, {}, {}, {}, { extraType: "bye", extras: 1, runs: 1 }).bowlers[0]!.maidens).toBe(1);
    expect(play({ legal: false, extraType: "wide", extras: 1, runs: 1 }, {}, {}, {}, {}, {}, {}).bowlers[0]!.maidens).toBe(0);
  });

  it("does not credit a run out to the bowler", () => {
    const inn = play({ wicket: { kind: "run out", player: "A", fielder: "Y", next: "C" } });
    expect([inn.wickets, inn.bowlers[0]!.wickets, inn.striker]).toEqual([1, 0, "C"]);
  });

  it("works out run rate from balls, not from the overs decimal", () => {
    expect(runRate(45, 27)).toBe(10); // 4.3 overs is 4.5, not 4.3
    expect(runRate(0, 0)).toBe(0);
  });

  it("puts runs in the right bucket", () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual(["0-5", "0-5", "6-10", "6-10", "11+", "11+"]);
  });
});

describe("simulator, over 300 whole matches", () => {
  const matches = Array.from({ length: 300 }, (_, i) => playMatch(i + 1));

  it("keeps the score on every ball equal to the scorecard", () => {
    for (const balls of matches) {
      const state = emptyState();
      for (const b of balls) {
        applyBall(state, b);
        const inn = state.innings.at(-1)!;
        const { extras } = inn;
        expect(inn.runs).toBe(b.score.runs);
        expect(inn.wickets).toBe(b.score.wickets);
        expect(formatOvers(inn.legalBalls)).toBe(b.score.overs);
        expect(inn.batters.reduce((n, x) => n + x.runs, 0) + extras.wide + extras.noball + extras.bye + extras.legbye).toBe(inn.runs);
        expect(inn.overRuns.reduce((a, x) => a + x, 0)).toBe(inn.runs);
        expect(inn.bowlers.reduce((n, x) => n + x.legalBalls, 0)).toBe(inn.legalBalls);
      }
    }
  });

  it("numbers balls without gaps", () => {
    for (const balls of matches) expect(balls.map((b) => b.seq)).toEqual(balls.map((_, i) => i + 1));
  });

  it("follows the bowling limits", () => {
    for (const balls of matches) {
      for (const innings of [1, 2]) {
        const overs = new Map<number, Set<string>>();
        for (const b of balls) if (b.innings === innings) overs.set(b.over, (overs.get(b.over) ?? new Set()).add(b.bowler));
        const order = [...overs.values()].map((s) => [...s]);
        expect(order.every((s) => s.length === 1)).toBe(true);
        const bowlers = order.map((s) => s[0]!);
        expect(bowlers.every((b, i) => b !== bowlers[i - 1])).toBe(true);
        for (const b of new Set(bowlers)) expect(bowlers.filter((x) => x === b).length).toBeLessThanOrEqual(4);
      }
    }
  });

  it("ends innings and matches for the right reasons", () => {
    for (const balls of matches) {
      const [first, second] = [1, 2].map((n) => balls.filter((b) => b.innings === n).at(-1)!) as [Ball, Ball];
      expect(first.score.overs === "20.0" || first.score.wickets === 10).toBe(true);
      expect(second.score.target).toBe(first.score.runs + 1);
      const chased = second.score.runs >= first.score.runs + 1;
      expect(chased || second.score.overs === "20.0" || second.score.wickets === 10).toBe(true);
      expect(second.result).toMatch(chased ? /won by \d+ wickets?$/ : /won by \d+ runs?$|tied/);
    }
  });

  it("only allows a run out on a free hit", () => {
    for (const b of matches.flat()) if (b.freeHit && b.wicket) expect(b.wicket.kind).toBe("run out");
  });

  it("produces believable scores", () => {
    const totals = matches.map((m) => m.filter((b) => b.innings === 1).at(-1)!.score);
    const mean = totals.reduce((n, s) => n + s.runs, 0) / totals.length;
    expect(mean).toBeGreaterThan(140);
    expect(mean).toBeLessThan(195);
  });

  it("starts a new match after the last one, with seq still rising", () => {
    const state = buildState(matches[0]!);
    const next = nextBall(state, fixture);
    expect(next).toMatchObject({ round: 2, innings: 1, over: 1, ball: 1, seq: state.lastSeq + 1 });
    expect(next.batting).toBe("CHE");
  });
});
