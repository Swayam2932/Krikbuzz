import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ask } from "../server/ai/ask";
import { bankKey, fitsKind } from "../server/ai/commentary";
import { REPLAYS } from "../server/replays";
import { nextReplayBall } from "../shared/replay";
import { applyBall, emptyState, formatOvers } from "../shared/scoring";
import { factLine } from "../shared/simulator";
import type { ArchiveScorecard } from "../shared/archive";
import type { Ball } from "../shared/types";
import { noLlm, startServer, until } from "./helpers";

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  s = await startServer();
});
afterAll(() => s.close());

/** Plays one whole match in memory. */
function play(replay: (typeof REPLAYS)[number]) {
  const state = emptyState();
  const balls: Ball[] = [];
  while (!state.complete) {
    const ball = nextReplayBall(replay, state, balls.length);
    balls.push(ball);
    applyBall(state, ball);
    const inn = state.innings.at(-1)!;
    expect([inn.runs, inn.wickets, formatOvers(inn.legalBalls)]).toEqual([ball.score.runs, ball.score.wickets, ball.score.overs]);
    // The scorecard's idea of who faces next is the real one.
    if (ball.facing) expect(inn.striker).toBe(ball.facing);
  }
  return { state, balls };
}

describe("replays of real matches", () => {
  it.each(REPLAYS.map((r) => [r.id, r] as const))("%s ends exactly like the published scorecard", async (_id, replay) => {
    const { state } = play(replay);
    const card: ArchiveScorecard = (await s.get(`/results/${replay.info.resultId}`)).body.match;
    expect(card.date).toBe(replay.info.date);
    expect(state.result).toBe(card.result);
    for (const [i, real] of card.innings.entries()) {
      const inn = state.innings[i]!;
      const { wide, noball, bye, legbye } = inn.extras;
      expect([inn.runs, inn.wickets, formatOvers(inn.legalBalls), wide + noball + bye + legbye]).toEqual([real.runs, real.wickets, real.overs, real.extras]);
      expect(inn.batters.map((b) => [b.runs, b.balls, b.fours, b.sixes, b.out !== null])).toEqual(real.batting.map((b) => [b.runs, b.balls, b.fours, b.sixes, b.out !== null]));
      expect(inn.bowlers.map((b) => [b.legalBalls, b.maidens, b.runs, b.wickets])).toEqual(real.bowling.map((b) => [b.balls, b.maidens, b.runs, b.wickets]));
    }
  });

  it("are listed with their date, and leave the demo as it was", async () => {
    const { matches } = (await s.get("/matches")).body;
    expect(matches[0]).toMatchObject({ id: "demo", replay: null, status: "live" });
    const titles = matches.filter((m: { replay: unknown }) => m.replay).map((m: { title: string; replay: { date: string } }) => `${m.title}, ${m.replay.date}`);
    expect(titles.sort()).toEqual(["India v Australia, 2025-03-04", "India v Pakistan, 2021-10-24", "India v South Africa, 2024-06-29"]);
  });

  it("carry on after a restart, and start again as a new round without a gap in seq", async () => {
    const { MatchFeed } = await import("../server/feed");
    const feed = s.game.feeds.get("ind-pak-2021")!;
    const total = feed.replay!.balls.length;
    await until(() => feed.lastSeq > 0);
    while (feed.lastSeq < 100) await s.game.bowl(feed);
    const again = new MatchFeed(s.db, feed.match);
    await again.load();
    expect(again.played).toBe(100);
    expect(again.state).toEqual(feed.state);
    while (feed.lastSeq < total) await s.game.bowl(feed);
    expect(feed.state.result).toBe("Pakistan won by 10 wickets");
    const next = await s.game.bowl(feed);
    expect(next).toMatchObject({ seq: total + 1, round: 2, innings: 1, over: 1, ball: 1, score: { target: null } });
  });

  it("answer questions about the real players, with the longer powerplay of a one-day match", async () => {
    const replay = REPLAYS.find((r) => r.id === "ind-aus-2025")!;
    const { state, balls } = play(replay);
    const match = { id: replay.id, home: "AUS", away: "IND", overs: 50, loop: true, running: true };
    const data = { match, state, balls, lastBall: balls.at(-1)!, previousResult: null };
    expect((await ask(noLlm, "How many runs did Virat Kohli make?", data)).answer).toContain("made 84 off 98 balls");
    const first = balls.filter((b) => b.innings === 1 && b.over <= 10).at(-1)!.score;
    expect((await ask(noLlm, "What was Australia's powerplay score?", data)).answer).toContain(`scored ${first.runs} runs for ${first.wickets} wickets`);
    expect((await ask(noLlm, "Who won the previous match?", data)).answered).toBe(false);
  });

  it("never say how a ball was played, because the source does not", () => {
    for (const ball of REPLAYS.flatMap((r) => play(r).balls)) expect(factLine(ball)).not.toMatch(/undefined|null| to \.|, \./);
    const four = bankKey(play(REPLAYS[0]!).balls.find((b) => b.boundary === 4)!);
    expect(fitsKind(four, false, "{batter} finds the boundary, four more off {bowler}!")).toBe(true);
    expect(fitsKind(four, false, "{batter} drives {bowler} for four!")).toBe(false);
    expect(fitsKind(four, false, "{batter} sends it through cover for four!")).toBe(false);
  });
});
