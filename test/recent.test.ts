import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Recent } from "../server/recent";
import { dates, leaguesOn, matchesOn, seasonTitles, toursOn, type PageInfo } from "../server/wiki";
import type { RecentMatch } from "../shared/archive";
import { startServer } from "./helpers";

const info: PageInfo = { title: "Sri Lankan cricket team in India in 2026–27", series: "Sri Lanka in India", kind: "international", gender: "men", format: "ODI" };
const read = (text: string, today = "2026-12-27", more: Partial<PageInfo> = {}) => matchesOn({ title: more.title ?? info.title, text }, { ...info, ...more }, today);
const t20 = (date: string, fields: string) => `===2nd T20I===
{{Single-innings cricket match
| date = ${date}
| team1 = {{cr-rt|IND}}
| team2 = {{cr|SL}}
${fields}
| report = [https://www.cricinfo.com/series/sri-lanka-in-india-1529220/india-vs-sri-lanka-1529239/live-cricket-score Scorecard]
| venue = [[Barabati Stadium]], [[Cuttack]]
}}`;

describe("reading matches from Wikipedia", () => {
  it("reads a finished match, and takes the match number from the link, not the series number", () => {
    const [m] = read(t20("24 December 2026", "| score1 = 191/8 (20 overs)\n| score2 = 161 (19.2 overs)\n| result = India won by 30 runs<ref>{{cite web |title=x}}</ref>"));
    expect(m).toMatchObject({ id: "1529239", date: "2026-12-24", format: "T20I", label: "2nd T20I", teams: ["India", "Sri Lanka"], winner: "India", result: "India won by 30 runs", status: "finished", venue: "Barabati Stadium, Cuttack" });
    expect(m!.scores).toEqual([{ team: "India", runs: 191, wickets: 8, overs: "20" }, { team: "Sri Lanka", runs: 161, wickets: 10, overs: "19.2" }]);
  });
  it("turns Australian scores round and corrects 'win by'", () => {
    const [m] = read(t20("24 December 2026", "| score1 = 9/228 (20 overs)\n| score2 = 4/9 (2 overs)\n| result = India win by 25 runs"));
    expect(m!.scores.map((s) => [s.runs, s.wickets])).toEqual([[228, 9], [9, 4]]);
    expect(m!.result).toBe("India won by 25 runs");
  });
  it("shows a Test in play with its state, and four innings in order", () => {
    const test = `===3rd Test===
{{Two-innings cricket match
| date = [[Boxing Day Test|26–30 December]] 2026
| team1 = {{cr-rt|AUS}}
| team2 = {{cr|NZ}}
| score-team1-inns1 = 228 (75.4 overs)
| score-team2-inns1 = ''3/329[[Declaration and forfeiture|d]] (90 overs)''
| score-team1-inns2 =
| result = ''Tea, Day 2''
| report = [https://www.cricinfo.com/ci/engine/match/1528713.html Scorecard]
}}`;
    const [m] = read(test);
    expect(m).toMatchObject({ id: "1528713", end: "2026-12-30", status: "playing", result: "Tea, Day 2", winner: null });
    expect(m!.scores).toMatchObject([{ runs: 228, wickets: 10 }, { runs: 329, wickets: 3, declared: true }]);
  });
  it("lists a match to come, but leaves out a past one that nobody has written up", () => {
    expect(read(t20("28 December 2026", "| score1 = \n| result = "))[0]).toMatchObject({ status: "upcoming", scores: [], result: "" });
    expect(read(t20("24 December 2026", "| score1 = \n| result = "))).toEqual([]);
  });
  it("reads dates that cross a month or a year, with or without the year", () => {
    expect(dates("30 December – 3 January", info.title)).toEqual({ start: "2026-12-30", end: "2027-01-03" });
    expect(dates("30 December 2026 – 3 January 2027", "")).toEqual({ start: "2026-12-30", end: "2027-01-03" });
    expect(dates("{{Start date|df=y|2027|2|14}}", "")).toEqual({ start: "2027-02-14", end: null });
    expect(dates("4 February", info.title)).toEqual({ start: "2027-02-04", end: null });
  });
  it("finds the tours that are on, without youth teams", () => {
    const row = (date: string) => `| [https://x.example ODI 1] || ${date} || [[Ground]] ||`;
    const text = `===Zimbabwe women in India===\n{{main|Tour A}}\n${row("22 December")}\n===Ireland in Pakistan===\n{{main|Tour B}}\n${row("2 March")}\n===Under-19 Asia Cup===\n{{main|2026 ACC Under-19 Asia Cup}}\n${row("22 December")}`;
    expect(toursOn({ title: "International cricket in 2026–27", text }, "2026-12-19", "2027-01-03")).toEqual([{ title: "Tour A", series: "Zimbabwe in India", kind: "international", gender: "women", format: "ODI" }]);
  });
  it("knows which season pages and leagues to look for as the year turns", () => {
    expect(seasonTitles("2026-12-27")).toEqual(["International cricket in 2026–27"]);
    expect(seasonTitles("2027-01-10")).toEqual(["International cricket in 2026–27"]);
    expect(seasonTitles("2027-07-01")).toEqual(["International cricket in 2027"]);
    expect(leaguesOn("2027-01-10").map((l) => l.title)).toContain("2026–27 Big Bash League season");
    expect(leaguesOn("2027-04-10").map((l) => l.title)).toContain("2027 Indian Premier League");
  });
});

describe("keeping results fresh", () => {
  it("keeps the last good results when a read fails or comes back empty", async () => {
    const saved = read(t20("24 December 2026", "| score1 = 1/0 (1 overs)\n| result = India won by 30 runs"));
    for (const get of [async () => Promise.reject(new Error("offline")), async () => []]) {
      const recent = new Recent(saved, "2026-12-21", get);
      await expect(recent.refresh()).rejects.toThrow();
      expect(recent.matches).toBe(saved);
      expect(recent.checkedAt).toBeNull();
    }
  });
});

describe("this week and search", () => {
  let app: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => void (app = await startServer()));
  afterAll(() => app.close());

  it("puts newer results in front of the archive without repeating a match", async () => {
    const saved = JSON.parse(readFileSync("cricket-data/recent.json", "utf8")) as RecentMatch[];
    const finished = saved.filter((m) => m.status === "finished");
    const { body } = await app.get("/results?gender=men");
    const dates = body.items.map((m: { date: string }) => m.date);
    expect(dates).toEqual([...dates].sort().reverse());
    for (const m of finished) {
      const { body: page } = await app.get(`/results?gender=${m.gender}&format=${m.format}&q=${encodeURIComponent(m.teams.join(" "))}`);
      expect(page.items.filter((x: { date: string; teams: string[] }) => x.date === m.date && m.teams.every((t) => x.teams.includes(t)))).toHaveLength(1);
    }
  });
  it("answers /recent with a today in India", async () => {
    const { status, body } = await app.get("/recent");
    expect(status).toBe(200);
    expect(body).toMatchObject({ today: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), recent: expect.any(Array), upcoming: expect.any(Array), checkedAt: null });
  });
  it("searches teams, players, series and matches at once", async () => {
    const { body } = await app.get("/search?q=india");
    expect(body.teams[0]).toMatchObject({ name: "India", kind: "international" });
    expect(body.matches.length).toBeGreaterThan(0);
    expect((await app.get("/search?q=kohli")).body.players[0].name).toBe("Virat Kohli");
    expect((await app.get("/search?q=ipl%202026")).body.series[0].id).toBe("indian-premier-league-2026-men");
    expect((await app.get("/search?q=a")).status).toBe(400);
  });
});
