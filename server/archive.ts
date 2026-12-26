import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzip, gunzipSync } from "node:zlib";
import { Router } from "express";
import { z } from "zod";
import { FORMATS, FULL_MEMBERS, playerShard, teamId, type ArchiveIndex, type ArchiveMatch, type Fixtures, type PlayerProfile, type PlayerRow, type Rankings, type SeriesDetail } from "../shared/archive";
import { HttpError, parse } from "./errors";

const unzip = promisify(gunzip);
/** The same place seen from server/ in development and from dist/ in production. */
const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "cricket-data");
const PAGE = 20;
const DAY = 86_400_000;

const Gender = z.enum(["men", "women"]).default("men");
const Page = z.coerce.number().int().min(1).max(1000).default(1);
const SeriesQuery = z.object({ gender: Gender, kind: z.enum(["top", "international", "league", "domestic"]).optional(), q: z.string().trim().max(60).default(""), page: Page });
const ResultsQuery = z.object({ gender: Gender, format: z.enum(FORMATS).optional(), top: z.enum(["1"]).optional(), page: Page });
const PlayersQuery = z.object({ gender: z.enum(["men", "women"]).optional(), q: z.string().trim().max(60).default(""), page: Page });
const ByGender = z.object({ gender: Gender });

const paged = <T>(items: T[], page: number) => ({ items: items.slice((page - 1) * PAGE, page * PAGE), total: items.length, page, pages: Math.max(1, Math.ceil(items.length / PAGE)) });
const words = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** "Indian Premier League" is also found as "ipl". */
const initials = (name: string) => words(name).replace(/[^a-z ]/g, "").split(/\s+/).map((w) => w[0] ?? "").join("");
const missing = (what: string) => new HttpError(404, "not_found", `There is no ${what} with this id.`);

/**
 * Read-only pages of real cricket: series, results, teams, players, rankings and schedule.
 * The lists stay in memory. Scorecards and profiles are read from disk when someone opens one.
 */
export function archiveRoutes(dir = DATA): Router {
  const load = <T>(name: string): T => JSON.parse(gunzipSync(readFileSync(path.join(dir, "archive", `${name}.json.gz`))).toString()) as T;
  const plain = <T>(name: string): T => JSON.parse(readFileSync(path.join(dir, `${name}.json`), "utf8")) as T;

  const index = load<ArchiveIndex>("index");
  const players = load<PlayerRow[]>("players");
  const rankings = plain<Rankings>("rankings");
  const schedule = plain<Fixtures>("fixtures");
  const seriesById = new Map(index.series.map((s) => [s.id, s]));
  const seriesText = new Map(index.series.map((s) => [s.id, words(`${s.name} ${initials(s.name)} ${s.season} ${s.teams.join(" ")}`)]));
  const matchById = new Map(index.matches.map((m) => [m.id, m]));
  const teamById = new Map(index.teams.map((t) => [t.id, t]));
  const playerIds = new Set(players.map((p) => p.id));
  /**
   * Rankings give names only. A name links to a profile when exactly one player of that gender has it.
   * Cricsheet knows some players just as "S Mandhana", so then the initial, surname and country must fit exactly one.
   */
  const byName = Map.groupBy(players, (p) => `${p.gender} ${words(p.name)}`);
  const byInitial = Map.groupBy(players, (p) => `${p.gender} ${words(p.team)} ${words(p.short)}`);
  const profileOf = (gender: string, name: string, country: string | null) => {
    const same = byName.get(`${gender} ${words(name)}`) ?? [];
    if (same.length) return same.length === 1 ? same[0]! : null;
    const [first = "", ...rest] = name.split(" ");
    const near = byInitial.get(`${gender} ${words(country ?? "")} ${words(`${first[0]} ${rest.join(" ")}`)}`) ?? [];
    if (near.length !== 1) return null;
    near[0]!.name = name;
    return near[0]!;
  };
  const tables = rankings.tables.map((t) => ({
    ...t,
    rows: t.rows.map((row) => {
      const id = teamId(row.name, t.gender);
      return { ...row, id: t.type === "teams" ? (teamById.has(id) ? id : null) : (profileOf(t.gender, row.name, row.team)?.id ?? null) };
    }),
  }));

  const fullNames = new Map(players.map((p) => [p.id, p.name]));
  const named = <T extends { id: string | null; name: string }>(list: T[]) => list.map((p) => ({ ...p, name: (p.id && fullNames.get(p.id)) || p.name }));
  /** What most fans look for first: full members against each other, and the big leagues. */
  const isTop = (kind: string, teams: string[]) => kind === "league" || (kind === "international" && teams.filter((t) => FULL_MEMBERS.includes(t)).length >= 2);
  const topMatches = new Set(index.matches.filter((m) => isTop(seriesById.get(m.seriesId)!.kind, m.teams)).map((m) => m.id));
  const search = new Map(players.map((p) => [p.id, words(`${p.name} ${p.short}`)]));
  const source = { name: "Cricsheet", url: "https://cricsheet.org", upTo: index.upTo };
  const activeSince = new Date(Date.parse(index.upTo) - 365 * DAY).toISOString().slice(0, 10);
  players.sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name));

  const cache = new Map<string, Promise<unknown>>();
  /** `name` only ever comes from ids that are in the index, never straight from the address. */
  const read = <T>(name: string): Promise<T> => {
    const hit = cache.get(name);
    if (hit) return hit as Promise<T>;
    const value = readFile(path.join(dir, "archive", `${name}.json.gz`)).then(unzip).then((b) => JSON.parse(b.toString()) as T);
    cache.set(name, value);
    value.catch(() => cache.delete(name));
    if (cache.size > 24) cache.delete(cache.keys().next().value!);
    return value;
  };

  const next = (s: Fixtures["series"][number]) => s.fixtures[0]?.date ?? s.start;

  const router = Router();
  const cached = "public, max-age=300";

  router.get("/series", (req, res) => {
    const { gender, kind, q, page } = parse(SeriesQuery, req.query);
    const want = words(q).split(/\s+/).filter(Boolean);
    const list = index.series.filter((s) => s.gender === gender && (!kind || (kind === "top" ? isTop(s.kind, s.teams) : s.kind === kind)) && want.every((w) => seriesText.get(s.id)!.includes(w)));
    res.set("Cache-Control", cached).json({ ...paged(list, page), source });
  });
  router.get("/series/:id", async (req, res) => {
    const series = seriesById.get(req.params.id);
    if (!series) throw missing("series");
    const { scorecards, ...detail } = await read<SeriesDetail>(`series/${series.id}`);
    res.set("Cache-Control", cached).json({ series, ...detail, runs: named(detail.runs), wickets: named(detail.wickets), matches: scorecards.map((s) => matchById.get(s.id)!), source });
  });

  router.get("/results", (req, res) => {
    const { gender, format, top, page } = parse(ResultsQuery, req.query);
    res.set("Cache-Control", cached).json({ ...paged(index.matches.filter((m) => m.gender === gender && (!format || m.format === format) && (!top || topMatches.has(m.id))), page), source });
  });
  router.get("/results/:id", async (req, res) => {
    const match = matchById.get(req.params.id);
    if (!match) throw missing("result");
    const { scorecards } = await read<SeriesDetail>(`series/${match.seriesId}`);
    res.set("Cache-Control", cached).json({ match: scorecards.find((s) => s.id === match.id)!, source });
  });

  router.get("/teams", (req, res) => {
    const { gender } = parse(ByGender, req.query);
    const teams = index.teams.filter((t) => t.gender === gender && t.lastPlayed >= activeSince).map(({ squad: _squad, ...t }) => t);
    res.set("Cache-Control", cached).json({ teams, source });
  });
  router.get("/teams/:id", (req, res) => {
    const team = teamById.get(req.params.id);
    if (!team) throw missing("team");
    const mine = (m: ArchiveMatch) => m.gender === team.gender && m.teams.includes(team.name);
    res.set("Cache-Control", cached).json({
      team: { ...team, squad: named(team.squad) },
      matches: index.matches.filter(mine).slice(0, 15),
      since: activeSince,
      source,
    });
  });

  router.get("/players", (req, res) => {
    const { gender, q, page } = parse(PlayersQuery, req.query);
    const want = words(q).split(/\s+/).filter(Boolean);
    const list = players.filter((p) => (!gender || p.gender === gender) && (want.length ? want.every((w) => search.get(p.id)!.includes(w)) : p.lastPlayed >= activeSince));
    res.set("Cache-Control", cached).json({ ...paged(list, page), source });
  });
  router.get("/players/:id", async (req, res) => {
    const { id } = req.params;
    if (!playerIds.has(id)) throw missing("player");
    const player = (await read<PlayerProfile[]>(`players/${playerShard(id)}`)).find((p) => p.id === id)!;
    const recent = player.recent.map((m) => ({ ...m, linked: matchById.has(m.matchId) }));
    res.set("Cache-Control", cached).json({ player: { ...player, fullName: fullNames.get(id)!, recent }, careerMatches: index.careerMatches, source });
  });

  router.get("/rankings", (req, res) => {
    const { gender } = parse(ByGender, req.query);
    res.set("Cache-Control", cached).json({
      rankingSource: rankings.source,
      tables: tables.filter((t) => t.gender === gender),
      form: index.form.filter((f) => f.gender === gender).map((f) => ({ ...f, runs: named(f.runs), wickets: named(f.wickets) })),
      source,
    });
  });

  router.get("/schedule", (req, res) => {
    const { gender } = parse(ByGender, req.query);
    const today = new Date().toISOString().slice(0, 10);
    const series = schedule.series
      .filter((s) => s.gender === gender)
      .map((s) => ({ ...s, fixtures: s.fixtures.filter((f) => (f.end ?? f.date) >= today) }))
      // A month-only date is the first of that month, so it stays until the month is over.
      .filter((s) => s.fixtures.length > 0 || (s.end ?? (s.monthOnly ? `${s.start.slice(0, 7)}-31` : s.start)) >= today)
      .sort((a, b) => next(a).localeCompare(next(b)));
    res.set("Cache-Control", cached).json({ checkedOn: schedule.checkedOn, series });
  });

  return router;
}
