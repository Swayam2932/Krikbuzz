import { describe, expect, it } from "vitest";
import { insights } from "../scripts/archive/teams";
import { upcomingFor } from "../server/fixtures";
import type { Fixtures, FixtureSeries, Tally, TeamInfo, TeamRecord } from "../shared/archive";

const tally = (won: number, played: number): Tally => ({ won, played, lost: played - won });
const record = (more: Partial<TeamRecord>): TeamRecord => ({
  format: "T20I",
  ...tally(5, 10),
  before: tally(5, 10),
  battingFirst: tally(0, 0),
  chasing: tally(0, 0),
  home: tally(0, 0),
  away: tally(0, 0),
  firstTotal: null,
  perWicket: null,
  highest: null,
  lowest: null,
  phases: [],
  peers: "full members",
  ...more,
});
const say = (r: Partial<TeamRecord>, all: Parameters<typeof insights>[3] = []) => insights("India", [record(r)], [], all, "2025-12-21");

describe("what stands out about a team", () => {
  it("says nothing about an ordinary team or a handful of matches", () => {
    expect(say({})).toEqual([]);
    expect(say({ ...tally(4, 4), battingFirst: tally(4, 4), chasing: tally(0, 4) })).toEqual([]);
  });
  it("names the weak side of a team that wins one way only", () => {
    expect(say({ battingFirst: tally(1, 6), chasing: tally(5, 6) })).toEqual([{ good: false, format: "T20I", text: "Weaker batting first in T20Is: won 1 of 6, against 5 of 6 chasing." }]);
  });
  it("compares each stage of the innings with similar teams, where fewer runs conceded is good", () => {
    const found = say({ phases: [{ name: "Powerplay", overs: "1-6", scored: 7, conceded: 7, average: 8 }] });
    expect(found.map((i) => [i.good, i.text.split(":")[0]])).toEqual([
      [true, "Hard to score off in the powerplay in T20Is"],
      [false, "Scores slowly in the powerplay in T20Is"],
    ]);
  });
  it("finds a losing run and stops counting at the last win", () => {
    const game = (date: string, winner: string) => ({ date, format: "T20I" as const, teams: ["India", "England"] as [string, string], winner });
    const run = ["2026-05-05", "2026-05-04", "2026-05-03", "2026-05-02"].map((d) => game(d, "England"));
    expect(say({}, [...run, game("2026-05-01", "India"), game("2026-04-01", "England")])).toMatchObject([{ good: false, text: "Has lost the last 4 T20Is against England." }]);
  });
});

describe("a team's matches to come", () => {
  const series = (more: Partial<FixtureSeries>): FixtureSeries => ({ name: "", gender: "men", kind: "international", start: "2027-01-01", end: "2027-01-31", source: "", fixtures: [], ...more });
  const schedule: Fixtures = {
    checkedOn: "2026-12-26",
    series: [
      series({ name: "World Cup", start: "2027-02-01", end: "2027-02-20", fixtures: [{ date: "2027-02-01", label: "India v Kenya", venue: null }, { date: "2027-02-02", label: "Kenya v Oman", venue: null }] }),
      series({ name: "Zimbabwe in India", fixtures: [{ date: "2026-12-01", label: "1st ODI", venue: "Pune" }, { date: "2027-01-03", label: "2nd ODI", venue: "Kolkata" }] }),
      series({ name: "India in Kenya", gender: "women" }),
      series({ name: "Indian Premier League 2027", kind: "league", start: "2027-03-01", monthOnly: true, end: null }),
    ],
  };
  const team = (more: Partial<TeamInfo>): TeamInfo => ({ id: "", name: "India", gender: "men", kind: "international", competition: null, matches: 0, won: 0, lost: 0, lastPlayed: "", form: [], ...more });

  it("takes whole tours and its own tournament matches, soonest first, without finished ones", () => {
    expect(upcomingFor(team({}), schedule, "2026-12-26").map((f) => [f.start, f.against, f.label])).toEqual([["2027-01-03", "Zimbabwe", "2nd ODI"], ["2027-02-01", "Kenya", null]]);
  });
  it("shows a club its season when the matches are not announced", () => {
    expect(upcomingFor(team({ name: "Mumbai Indians", kind: "league", competition: "Indian Premier League" }), schedule, "2026-12-26")).toMatchObject([{ series: "Indian Premier League 2027", monthOnly: true, against: null }]);
  });
});
