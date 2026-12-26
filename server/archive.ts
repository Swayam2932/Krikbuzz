import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzip, gunzipSync } from "node:zlib";
import { Router } from "express";
import { z } from "zod";
import { FORMATS, FULL_MEMBERS, playerShard, teamId, type ArchiveIndex, type ArchiveMatch, type Fixtures, type PlayerProfile, type PlayerRow, type Rankings, type SeriesDetail, type TeamDetail, type TeamInfo, type TeamPageData, type TeamRank } from "../shared/archive";
import { stillToCome, upcomingFor } from "./fixtures";
import { HttpError, parse } from "./errors";

const unzip = promisify(gunzip);
/** The same place seen from server/ in development and from dist/ in production. */
const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "cricket-data");
const PAGE = 20;
const DAY = 86_400_000;

const Gender = z.enum(["men", "women"]).default("men");
const Page = z.coerce.number().int().min(1).max(1000).default(1);
const SeriesQuery = z.object({ gender: Gender, kind: z.enum(["top", "international", "league", "domestic"]).optional(), q: z.string().trim().max(60).default(""), page: Page });
const ResultsQuery = z.object({ gender: Gender, format: z.enum(FORMATS).optional(), top: z.enum(["1"]).optional(), team: z.string().max(80).optional(), page: Page });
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
  // Cricsheet does not publish Afghanistan's matches, but its rankings and schedule are known.
  const stub: TeamInfo = { id: teamId("Afghanistan", "men"), name: "Afghanistan", gender: "men", kind: "international", competition: null, matches: 0, won: 0, lost: 0, lastPlayed: index.upTo, form: [] };
  const hasMatches = index.teams.some((t) => t.id === stub.id);
  if (!hasMatches) index.teams.push(stub);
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

  const ranks = Map.groupBy(
    tables.filter((t) => t.type === "teams").flatMap((t) => t.rows.map((row): TeamRank & { id: string | null } => ({ id: row.id, format: t.format, rank: row.rank, rating: row.rating }))),
    (row) => row.id,
  );
  const withRanks = (t: TeamInfo) => ({ ...t, ranks: t.kind === "international" ? (ranks.get(t.id) ?? []).map(({ id: _id, ...rank }) => rank).sort((a, b) => FORMATS.indexOf(a.format) - FORMATS.indexOf(b.format)) : [] });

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
    const { gender, format, top, team: id, page } = parse(ResultsQuery, req.query);
    const team = id === undefined ? null : teamById.get(id);
    if (team === undefined) throw missing("team");
    const wanted = (m: ArchiveMatch) => (team ? m.gender === team.gender && m.teams.includes(team.name) : m.gender === gender);
    res.set("Cache-Control", cached).json({ ...paged(index.matches.filter((m) => wanted(m) && (!format || m.format === format) && (!top || topMatches.has(m.id))), page), source });
  });
  router.get("/results/:id", async (req, res) => {
    const match = matchById.get(req.params.id);
    if (!match) throw missing("result");
    const { scorecards } = await read<SeriesDetail>(`series/${match.seriesId}`);
    res.set("Cache-Control", cached).json({ match: scorecards.find((s) => s.id === match.id)!, source });
  });

  router.get("/teams", (req, res) => {
    const { gender } = parse(ByGender, req.query);
    const teams = index.teams.filter((t) => t.gender === gender && t.lastPlayed >= activeSince).map(withRanks);
    res.set("Cache-Control", cached).json({ teams, source });
  });
  router.get("/teams/:id", async (req, res) => {
    const team = teamById.get(req.params.id);
    if (!team) throw missing("team");
    const known = team !== stub;
    const detail: TeamDetail = known ? await read<TeamDetail>(`teams/${team.id}`) : { since: activeSince, records: [], insights: [], headToHead: [], recent: [], players: [] };
    const other = teamById.get(teamId(team.name, team.gender === "men" ? "women" : "men"));
    const body: TeamPageData = {
      ...detail,
      team: withRanks(team),
      other: other && other.lastPlayed >= activeSince ? { id: other.id, gender: other.gender } : null,
      players: named(detail.players),
      insights: detail.insights.map((i) => ({ ...i, text: i.text.replace(/\{(\w+)\|([^}]+)\}/, (_, id: string, name: string) => `{${id}|${fullNames.get(id) ?? name}}`) })),
      upcoming: upcomingFor(team, schedule, new Date().toISOString().slice(0, 10)),
      rankedPlayers: team.kind === "international" ? tables.flatMap((t) => (t.gender === team.gender && t.type !== "teams" ? t.rows.filter((r) => r.team === team.name).map((r) => ({ id: r.id, name: r.name, list: t.type as Exclude<typeof t.type, "teams">, format: t.format, rank: r.rank })) : [])).sort((a, b) => a.rank - b.rank) : [],
      hasMatches: known,
    };
    res.set("Cache-Control", cached).json({ ...body, source });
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
    const series = stillToCome(schedule, today).filter((s) => s.gender === gender);
    res.set("Cache-Control", cached).json({ checkedOn: schedule.checkedOn, series });
  });

  return router;
}
