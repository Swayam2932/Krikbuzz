import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "./helpers";

let app: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  app = await startServer();
});
afterAll(() => app.close());

describe("series and results", () => {
  it("lists men's and women's series apart", async () => {
    for (const gender of ["men", "women"]) {
      const { status, body } = await app.get(`/series?gender=${gender}`);
      expect(status).toBe(200);
      expect(body.items.length).toBeGreaterThan(0);
      expect(body.items.every((s: { gender: string }) => s.gender === gender)).toBe(true);
    }
  });
  it("finds a league by its initials", async () => {
    const { body } = await app.get("/series?q=ipl%202026");
    expect(body.items[0].id).toBe("indian-premier-league-2026-men");
  });
  it("rebuilds the IPL 2026 points table from the results", async () => {
    const { body } = await app.get("/series/indian-premier-league-2026-men");
    expect(body.matches).toHaveLength(74);
    const [table] = body.tables;
    expect(table.rows).toHaveLength(10);
    for (const r of table.rows) {
      expect(r.played).toBe(14);
      expect(r.won + r.lost + r.other).toBe(14);
      expect(r.points).toBe(r.won * 2 + r.other);
    }
  });
  it("opens a scorecard whose batting and extras add up to the total", async () => {
    const { body: list } = await app.get("/results?format=ODI&top=1");
    const { status, body } = await app.get(`/results/${list.items[0].id}`);
    expect(status).toBe(200);
    for (const inn of body.match.innings)
      expect(inn.batting.reduce((sum: number, b: { runs: number }) => sum + b.runs, inn.extras)).toBe(inn.runs);
  });
  it("pages through results without repeating any", async () => {
    const [a, b] = await Promise.all([app.get("/results?page=1"), app.get("/results?page=2")]);
    const ids = [...a.body.items, ...b.body.items].map((m: { id: string }) => m.id);
    expect(new Set(ids).size).toBe(40);
  });
});

describe("teams and players", () => {
  it("opens a team, and every player in its squad has a profile", async () => {
    const { body } = await app.get("/teams/india-women");
    expect(body.team).toMatchObject({ name: "India", gender: "women" });
    const statuses = await Promise.all(body.players.map(async (p: { id: string }) => (await app.get(`/players/${p.id}`)).status));
    expect(statuses.length).toBeGreaterThan(10);
    expect(statuses.every((s) => s === 200)).toBe(true);
  });
  it("gives each team its ranks, form and record, and lists Afghanistan without results", async () => {
    const { body } = await app.get("/teams?gender=men");
    const find = (name: string) => body.teams.find((t: { name: string }) => t.name === name);
    expect(find("India").ranks.map((r: { format: string }) => r.format)).toEqual(["Test", "ODI", "T20I"]);
    expect(find("India").form).toHaveLength(5);
    expect(find("Afghanistan")).toMatchObject({ matches: 0, form: [] });
    const { status, body: page } = await app.get("/teams/afghanistan-men");
    expect(status).toBe(200);
    expect(page).toMatchObject({ hasMatches: false, records: [] });
    expect(page.rankedPlayers.length).toBeGreaterThan(0);
  });
  it("backs a team page with records that add up", async () => {
    const { body } = await app.get("/teams/india-men");
    expect(body.insights.length).toBeGreaterThan(3);
    expect(body.records.reduce((n: number, r: { played: number }) => n + r.played, 0)).toBe(body.team.matches);
    for (const r of body.records.filter((x: { format: string }) => x.format !== "Test")) {
      expect(r.battingFirst.won + r.chasing.won).toBeLessThanOrEqual(r.won);
      expect(r.phases).toHaveLength(3);
    }
  });
  it("shows only the chosen team's results", async () => {
    const { body } = await app.get("/results?team=india-women&format=ODI");
    expect(body.items.length).toBeGreaterThan(5);
    for (const m of body.items) {
      expect(m.teams).toContain("India");
      expect(m).toMatchObject({ gender: "women", format: "ODI" });
    }
    expect((await app.get("/results?team=nope")).status).toBe(404);
  });
  it("finds a player by full name or scorecard name", async () => {
    for (const q of ["virat kohli", "v kohli"]) {
      const { body } = await app.get(`/players?q=${encodeURIComponent(q)}`);
      expect(body.items[0]).toMatchObject({ name: "Virat Kohli", gender: "men" });
    }
  });
});

describe("rankings and schedule", () => {
  it("links a ranked player whom the match data knows only by initial", async () => {
    const { body } = await app.get("/rankings?gender=women");
    const row = body.tables.flatMap((t: { rows: { name: string; id: string | null }[] }) => t.rows).find((r: { name: string }) => r.name === "Smriti Mandhana");
    expect((await app.get(`/players/${row.id}`)).body.player).toMatchObject({ name: "S Mandhana", fullName: "Smriti Mandhana" });
    expect((await app.get("/players?q=smriti")).body.items[0].id).toBe(row.id);
  });
  it("has teams, batting, bowling and all-rounders for each format, best first", async () => {
    const formats = { men: ["Test", "ODI", "T20I"], women: ["ODI", "T20I"] };
    for (const [gender, list] of Object.entries(formats)) {
      const { body } = await app.get(`/rankings?gender=${gender}`);
      expect(body.tables).toHaveLength(list.length * 4);
      for (const t of body.tables) {
        const ratings = t.rows.map((r: { rating: number }) => r.rating);
        expect(ratings.length).toBeGreaterThanOrEqual(10);
        expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
      }
    }
  });
  it("never shows a match that is over", async () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const gender of ["men", "women"]) {
      const { status, body } = await app.get(`/schedule?gender=${gender}`);
      expect(status).toBe(200);
      for (const s of body.series) for (const f of s.fixtures) expect((f.end ?? f.date) >= today).toBe(true);
    }
  });
});

describe("bad requests", () => {
  it("answers 404 for unknown ids, including paths that try to leave the folder", async () => {
    for (const path of ["/series/nope", "/series/..%2Findex", "/results/0", "/teams/nope", "/players/..%2F..%2Fpackage", "/players/__proto__"]) {
      const { status, body } = await app.get(path);
      expect([path, status, body.code]).toEqual([path, 404, "not_found"]);
    }
  });
  it("answers 400 for a filter it does not know", async () => {
    expect((await app.get("/series?gender=other")).status).toBe(400);
    expect((await app.get("/results?page=0")).status).toBe(400);
  });
});
