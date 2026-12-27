import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initials, queryWords, search, searchOrNear, searchWords, teamWords } from "../shared/search";
import { startServer } from "./helpers";

describe("search rules", () => {
  const teams = (q: string, options = {}) => search(["India", "Indonesia", "South Africa", "Samoa", "Royal Challengers Bengaluru"], q, (t) => [...searchWords(t), ...teamWords(t)], options);

  it("matches the start of words, short names and initials", () => {
    expect(teams("rcb")).toEqual(["Royal Challengers Bengaluru"]);
    expect(teams("bangalore")).toEqual(["Royal Challengers Bengaluru"]);
    expect(teams("southafrica")).toEqual(["South Africa"]);
    expect(teams("ind", { best: true })).toEqual(["India", "Indonesia"]);
    expect(teams("dia")).toEqual([]);
  });
  it("puts the exact short name first, or keeps only that in a list by date", () => {
    expect(teams("sa", { best: true })).toEqual(["South Africa", "Samoa"]);
    expect(teams("sa")).toEqual(["South Africa"]);
  });
  it("drops the words between two teams, but keeps an initial", () => {
    expect(queryWords("India vs Sri Lanka")).toEqual(["india", "sri", "lanka"]);
    expect(queryWords("v kohli")).toEqual(["v", "kohli"]);
    expect(queryWords("Women's Ashes")).toEqual(["women", "ashes"]);
    expect(queryWords("%%")).toEqual([]);
  });
  it("finds names with and without an apostrophe", () => {
    for (const q of ["o'brien", "o’brien", "obrien", "brien"]) expect(search(["Kevin O'Brien"], q, (n) => searchWords(n))).toHaveLength(1);
    expect(initials("Women's Premier League 2026")).toBe("wpl");
    expect(initials("ICC World Test Championship 2025")).toBe("wtc");
  });
  it("tries close spellings only when nothing fits", () => {
    const names = ["Virat Kohli", "Vimal Kohler"];
    const near = (q: string) => searchOrNear(names, q, (n) => searchWords(n));
    expect(near("viraat")).toEqual(["Virat Kohli"]);
    expect(near("kolhi")).toEqual(["Virat Kohli"]);
    expect(near("kohli")).toEqual(["Virat Kohli"]);
    expect(near("xyzzy")).toEqual([]);
  });
});

describe("site search", () => {
  let app: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => void (app = await startServer()));
  afterAll(() => app.close());
  const find = async (q: string) => (await app.get(`/search?q=${encodeURIComponent(q)}`)).body;

  it.each([
    ["India Women", "india-women"],
    ["rcb", "royal-challengers-bengaluru-men"],
    ["wi", "west-indies-men"],
    ["sri lanka women", "sri-lanka-women"],
    ["austrlia", "australia-men"],
  ])("finds the team for %s", async (q, id) => {
    expect((await find(q)).teams.slice(0, 2).map((t: { id: string }) => t.id)).toContain(id);
  });
  it.each(["koli", "viraat", "v kohli", "Kohli Virat", "viraat kholi"])("finds Virat Kohli for %s", async (q) => {
    expect((await find(q)).players.map((p: { name: string }) => p.name)).toContain("Virat Kohli");
  });
  it("finds matches between two teams, however it is typed", async () => {
    for (const q of ["india v sri lanka", "india vs sri lanka", "Sri Lanka India", "ind vs sl"]) {
      const { matches } = await find(q);
      expect(matches.length).toBeGreaterThan(0);
      for (const m of matches) expect([...m.teams].sort()).toEqual(["India", "Sri Lanka"]);
    }
  });
  it("answers nothing for nonsense, without an error", async () => {
    for (const q of ["xyzzy", "%%", "()*"]) expect(await find(q)).toMatchObject({ teams: [], players: [], series: [], upcoming: [], matches: [] });
  });
  it("uses the same rules in the lists", async () => {
    expect((await app.get("/players?gender=men&q=koli")).body.items.map((p: { name: string }) => p.name)).toContain("Virat Kohli");
    expect((await app.get("/series?gender=men&q=rcb")).body.items[0].name).toContain("Indian Premier League");
    const { items } = (await app.get("/results?gender=women&q=ind%20vs%20sa")).body;
    expect(items.length).toBeGreaterThan(0);
    for (const m of items) expect([...m.teams].sort()).toEqual(["India", "South Africa"]);
  });
});
