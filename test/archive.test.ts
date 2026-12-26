import { describe, expect, it } from "vitest";
import { Builder, formatOf, fullName, pointsTables, resultText, scorecard, type SourceMatch } from "../scripts/archive/convert";

type Delivery = NonNullable<NonNullable<SourceMatch["innings"]>[number]["overs"]>[number]["deliveries"][number];
const ball = (batter: string, bowler: string, runs = 0, more: Partial<Delivery> = {}): Delivery => ({
  batter,
  bowler,
  non_striker: batter === "A One" ? "A Two" : "A One",
  runs: { batter: runs, extras: 0, total: runs },
  ...more,
});

const match = (info: Partial<SourceMatch["info"]> = {}, innings: SourceMatch["innings"] = []): SourceMatch => ({
  info: {
    dates: ["2026-04-01"],
    event: { name: "Test Premier League", match_number: 1 },
    gender: "male",
    match_type: "T20",
    outcome: { winner: "Alphas", by: { runs: 5 } },
    overs: 20,
    players: { Alphas: ["A One", "A Two", "A Three"], Betas: ["B One", "B Two"] },
    registry: { people: { "A One": "aa01", "A Two": "aa02", "A Three": "aa03", "B One": "bb01", "B Two": "bb02" } },
    season: "2026",
    team_type: "club",
    teams: ["Alphas", "Betas"],
    ...info,
  },
  innings,
});

const over = (deliveries: Delivery[], number = 0) => ({ over: number, deliveries });

describe("scorecards from ball-by-ball data", () => {
  const card = scorecard(
    "1",
    match({}, [
      {
        team: "Alphas",
        overs: [
          over([
            ball("A One", "B One", 4),
            ball("A One", "B One", 0, { runs: { batter: 0, extras: 1, total: 1 }, extras: { wides: 1 } }),
            ball("A One", "B One", 1, { runs: { batter: 1, extras: 1, total: 2 }, extras: { noballs: 1 } }),
            ball("A One", "B One", 0, { runs: { batter: 0, extras: 2, total: 2 }, extras: { legbyes: 2 } }),
            ball("A One", "B One", 0, { wickets: [{ player_out: "A Two", kind: "run out", fielders: [{ name: "B Two" }] }] }),
            ball("A One", "B One", 0, { wickets: [{ player_out: "A One", kind: "caught", fielders: [{ name: "B Two" }] }] }),
          ]),
        ],
      },
      { team: "Betas", super_over: true, overs: [over([ball("B One", "A One", 6)])] },
    ]),
  );
  const [inn] = card.innings;

  it("counts runs, extras, wickets and legal balls", () => {
    expect(inn).toMatchObject({ runs: 9, wickets: 2, overs: "0.4", extras: 4 });
  });
  it("does not count a wide as a ball faced, but counts a no-ball", () => {
    expect(inn!.batting[0]).toMatchObject({ name: "A One", runs: 5, balls: 5, fours: 1, out: "c B Two b B One" });
  });
  it("charges wides and no-balls to the bowler, not leg-byes, and gives no credit for a run out", () => {
    expect(inn!.bowling[0]).toMatchObject({ balls: 4, runs: 7, wickets: 1 });
    expect(inn!.batting[1]!.out).toBe("run out (B Two)");
  });
  it("leaves super overs out and lists who did not bat", () => {
    expect(card.innings).toHaveLength(1);
    expect(inn!.didNotBat).toEqual([{ id: "aa03", name: "A Three" }]);
  });
  it("does not count a retired-hurt batter as out", () => {
    const hurt = scorecard("2", match({}, [{ team: "Alphas", overs: [over([ball("A One", "B One", 2, { wickets: [{ player_out: "A One", kind: "retired hurt" }] })])] }]));
    expect(hurt.innings[0]).toMatchObject({ wickets: 0 });
    expect(hurt.innings[0]!.batting[0]!.out).toBeNull();
  });
});

describe("results and formats", () => {
  const text = (outcome: SourceMatch["info"]["outcome"]) => resultText(match({ outcome }).info);
  it("writes each kind of result", () => {
    expect(text({ winner: "Alphas", by: { wickets: 1 } })).toBe("Alphas won by 1 wicket");
    expect(text({ winner: "Alphas", by: { innings: 1, runs: 20 } })).toBe("Alphas won by an innings and 20 runs");
    expect(text({ winner: "Alphas", by: { runs: 9 }, method: "D/L" })).toBe("Alphas won by 9 runs (DLS)");
    expect(text({ result: "tie", eliminator: "Betas" })).toBe("Match tied, Betas won the super over");
    expect(text({ result: "draw" })).toBe("Match drawn");
    expect(text({ result: "no result" })).toBe("No result");
  });
  it("tells a T20 international from a league T20", () => {
    expect(formatOf(match())).toBe("T20");
    expect(formatOf(match({ team_type: "international" }))).toBe("T20I");
  });
});

describe("points tables", () => {
  /** An innings of `runs` runs in whole overs. */
  const total = (team: string, batter: string, bowler: string, runs: number, overs: number, target?: { runs: number; overs: number }) => ({
    team,
    ...(target ? { target } : {}),
    overs: Array.from({ length: overs }, (_, o) => over(Array.from({ length: 6 }, (_, b) => ball(batter, bowler, o === 0 && b === 0 ? runs : 0)), o)),
  });
  const table = (matches: SourceMatch[]) => pointsTables(matches.map((source, i) => ({ source, card: scorecard(String(i), source) })));
  const third = match({ teams: ["Alphas", "Gammas"], players: { Alphas: ["A One"], Gammas: ["B One"] }, outcome: { result: "no result" } });

  it("gives 2 for a win, 1 for a no result, and works out net run rate", () => {
    const [t] = table([match({}, [total("Alphas", "A One", "B One", 160, 20), total("Betas", "B One", "A One", 120, 20)]), third]);
    expect(t!.rows.map((r) => [r.team, r.played, r.points])).toEqual([["Alphas", 2, 3], ["Gammas", 1, 1], ["Betas", 1, 0]]);
    expect(t!.rows[0]!.netRunRate).toBe(2);
    expect(t!.rows[2]!.netRunRate).toBe(-2);
  });
  it("uses the revised target when rain cuts the chase", () => {
    const rain = match({ outcome: { winner: "Betas", by: { wickets: 5 }, method: "D/L" } }, [
      total("Alphas", "A One", "B One", 200, 20),
      total("Betas", "B One", "A One", 101, 10, { runs: 101, overs: 10 }),
    ]);
    expect(table([rain, third])[0]!.rows.find((r) => r.team === "Betas")!.netRunRate).toBe(0.1);
  });
  it("leaves knock-outs out, and makes no table for a two-team series", () => {
    const final = match({ event: { name: "Test Premier League", stage: "Final" } });
    expect(table([match(), third, final])[0]!.rows.find((r) => r.team === "Alphas")!.played).toBe(2);
    expect(table([match()])).toEqual([]);
  });
});

describe("players", () => {
  it("picks a readable full name only when it is clearly the same person", () => {
    expect(fullName("V Kohli", ["V Kohli", "Virat Kohli", "Kohli"])).toBe("Virat Kohli");
    expect(fullName("RG Sharma", ["Karan Sharma"])).toBe("RG Sharma");
    expect(fullName("Rashid Khan", [])).toBe("Rashid Khan");
  });
  it("adds up a career and keeps the IPL as its own line inside T20", () => {
    const builder = new Builder();
    const ipl = { event: { name: "Indian Premier League" } };
    builder.add("1", match(ipl, [{ team: "Alphas", overs: [over([ball("A One", "B One", 60)])] }]), true);
    builder.add("2", match({ ...ipl, dates: ["2026-04-03"] }, [{ team: "Alphas", overs: [over([ball("A One", "B One", 10, { wickets: [{ player_out: "A One", kind: "bowled" }] })])] }]), true);
    builder.add("3", match({ dates: ["2026-05-01"] }), false);
    const { players, index } = builder.finish(new Map());
    const one = players.find((p) => p.id === "aa01")!;
    expect(one.career.map((c) => [c.format, c.matches, c.runs, c.notOuts, c.fifties])).toEqual([["T20", 3, 70, 1, 1], ["IPL", 2, 70, 1, 1]]);
    expect(players.find((p) => p.id === "bb01")!.career[0]).toMatchObject({ wickets: 1, best: [1, 10] });
    expect(index.matches.map((m) => m.id)).toEqual(["2", "1"]);
    expect(index.careerMatches).toBe(3);
  });
});
