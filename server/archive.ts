import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzip, gunzipSync } from "node:zlib";
import { Router } from "express";
import { z } from "zod";
import { FORMATS, FULL_MEMBERS, playerShard, teamId, type ArchiveIndex, type ArchiveMatch, type Fixtures, type PlayerProfile, type PlayerRow, type Rankings, type RecentMatch, type RecentPage, type SeriesDetail, type SeriesInfo, type SiteSearch, type TeamDetail, type TeamInfo, type TeamPageData, type TeamRank } from "../shared/archive";
import { initials, queryWords, search, searchOrNear, searchWords, teamWords } from "../shared/search";
import { stillToCome, upcomingFor } from "./fixtures";
import { HttpError, parse } from "./errors";
import { Recent, todayInIndia } from "./recent";
import { dayBefore } from "./wiki";

const unzip = promisify(gunzip);
/** The same place seen from server/ in development and from dist/ in production. */
export const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "cricket-data");
const PAGE = 20;
const DAY = 86_400_000;

const Gender = z.enum(["men", "women"]).default("men");
const Page = z.coerce.number().int().min(1).max(1000).default(1);
const SeriesQuery = z.object({ gender: Gender, kind: z.enum(["top", "international", "league", "domestic"]).optional(), q: z.string().trim().max(60).default(""), page: Page });
const ResultsQuery = z.object({ gender: Gender, format: z.enum(FORMATS).optional(), top: z.enum(["1"]).optional(), team: z.string().max(80).optional(), q: z.string().trim().max(60).default(""), page: Page });
const PlayersQuery = z.object({ gender: z.enum(["men", "women"]).optional(), q: z.string().trim().max(60).default(""), page: Page });
const ByGender = z.object({ gender: Gender });

const paged = <T>(items: T[], page: number) => ({ items: items.slice((page - 1) * PAGE, page * PAGE), total: items.length, page, pages: Math.max(1, Math.ceil(items.length / PAGE)) });
const words = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const missing = (what: string) => new HttpError(404, "not_found", `There is no ${what} with this id.`);

/**
 * Read-only pages of real cricket: series, results, teams, players, rankings and schedule.
 * The lists stay in memory. Scorecards and profiles are read from disk when someone opens one.
 */
export function archiveRoutes(dir = DATA): { router: Router; recent: Recent } {
  const load = <T>(name: string): T => JSON.parse(gunzipSync(readFileSync(path.join(dir, "archive", `${name}.json.gz`))).toString()) as T;
  const plain = <T>(name: string): T => JSON.parse(readFileSync(path.join(dir, `${name}.json`), "utf8")) as T;

  const index = load<ArchiveIndex>("index");
  const players = load<PlayerRow[]>("players");
  const rankings = plain<Rankings>("rankings");
  const schedule = plain<Fixtures>("fixtures");
  const seriesById = new Map(index.series.map((s) => [s.id, s]));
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
  const source = { name: "Cricsheet", url: "https://cricsheet.org", upTo: index.upTo };
  const activeSince = new Date(Date.parse(index.upTo) - 365 * DAY).toISOString().slice(0, 10);
  players.sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name));

  const recent = new Recent(plain<RecentMatch[]>("recent"), index.upTo);
  const pairOf = (m: Pick<ArchiveMatch, "date" | "teams" | "gender">) => `${m.date} ${m.gender} ${[...m.teams].sort().join(" ")}`;
  const archived = new Set(index.matches.map(pairOf));
  /** Results newer than the archive, or that it lacks, in front of the ones it has. Built again only when a refresh brings something. */
  let merged = { version: -1, matches: [] as (ArchiveMatch | RecentMatch)[], byTeam: new Map<string, (ArchiveMatch | RecentMatch)[]>() };
  const allResults = () => {
    if (merged.version !== recent.version) {
      const extra = recent.matches.filter((m) => m.status === "finished" && !matchById.has(m.id) && !archived.has(pairOf(m)));
      merged = { version: recent.version, matches: [...extra, ...index.matches].sort((a, b) => b.date.localeCompare(a.date)), byTeam: new Map() };
      for (const m of merged.matches)
        for (const name of m.teams) {
          const id = teamId(name, m.gender);
          const list = merged.byTeam.get(id) ?? [];
          if (list.length < 10) list.push(m);
          merged.byTeam.set(id, list);
        }
    }
    return merged.matches;
  };
  /** A team's last ten results, with this week's in front. */
  const latestOf = (team: TeamInfo): TeamDetail["recent"] => {
    allResults();
    return (merged.byTeam.get(team.id) ?? []).map((m) => ({
      matchId: m.id,
      date: m.date,
      format: m.format,
      against: m.teams.find((t) => t !== team.name) ?? team.name,
      outcome: m.winner === team.name ? "W" : m.winner ? "L" : "D",
      result: m.result,
      scorecard: "scorecard" in m ? m.scorecard : null,
    }));
  };
  const isTopMatch = (m: ArchiveMatch | RecentMatch) => ("kind" in m ? isTop(m.kind, m.teams) : topMatches.has(m.id));

  /** The words each entry is found by. They are kept, and equal words share one string, so a search over all matches stays quick. */
  const shared = new Map<string, string>();
  const kept = new WeakMap<object, string[]>();
  const wordsFor = <T extends object>(make: (item: T) => string[]) => (item: T) => {
    let list = kept.get(item);
    if (!list) kept.set(item, (list = make(item).map((w) => shared.get(w) ?? (shared.set(w, w), w))));
    return list;
  };
  const teamsOf = (names: string[]) => names.flatMap(teamWords);
  const teamText = wordsFor((t: TeamInfo) => [...searchWords(t.name, t.gender, t.competition ?? ""), ...teamWords(t.name)]);
  const playerText = wordsFor((p: PlayerRow) => searchWords(p.name, p.short));
  const seriesText = wordsFor((s: SeriesInfo) => [...searchWords(s.name, s.season, s.gender, ...s.teams), initials(s.name), ...teamsOf(s.teams)]);
  const matchText = wordsFor((m: ArchiveMatch | RecentMatch) => [...searchWords(...m.teams, m.series, m.label, m.venue, m.format, m.gender), initials(m.series), ...teamsOf(m.teams)]);
  index.series.forEach(seriesText);
  index.matches.forEach(matchText);
  players.forEach(playerText);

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
    const list = searchOrNear(index.series.filter((s) => s.gender === gender && (!kind || (kind === "top" ? isTop(s.kind, s.teams) : s.kind === kind))), q, seriesText, { best: true });
    res.set("Cache-Control", cached).json({ ...paged(list, page), source });
  });
  router.get("/series/:id", async (req, res) => {
    const series = seriesById.get(req.params.id);
    if (!series) throw missing("series");
    const { scorecards, ...detail } = await read<SeriesDetail>(`series/${series.id}`);
    res.set("Cache-Control", cached).json({ series, ...detail, runs: named(detail.runs), wickets: named(detail.wickets), matches: scorecards.map((s) => matchById.get(s.id)!), source });
  });

  router.get("/results", (req, res) => {
    const { gender, format, top, team: id, q, page } = parse(ResultsQuery, req.query);
    const team = id === undefined ? null : teamById.get(id);
    if (team === undefined) throw missing("team");
    const wanted = (m: ArchiveMatch | RecentMatch) => (team ? m.gender === team.gender && m.teams.includes(team.name) : m.gender === gender);
    res.set("Cache-Control", cached).json({ ...paged(searchOrNear(allResults().filter((m) => wanted(m) && (!format || m.format === format) && (!top || isTopMatch(m))), q, matchText), page), source });
  });
  router.get("/results/:id", async (req, res) => {
    const match = matchById.get(req.params.id);
    if (!match) throw missing("result");
    const { scorecards } = await read<SeriesDetail>(`series/${match.seriesId}`);
    res.set("Cache-Control", cached).json({ match: scorecards.find((s) => s.id === match.id)!, source });
  });

  /** Real matches of this week. The simulated ones stay at /matches. */
  router.get("/recent", (_req, res) => {
    const today = todayInIndia();
    const [from, to] = [dayBefore(today, 7), dayBefore(today, -7)];
    const ours: RecentMatch[] = index.matches
      .filter((m) => m.date >= from)
      .map((m) => ({ ...m, kind: seriesById.get(m.seriesId)!.kind, end: null, status: "finished", scorecard: null, source: source.url }));
    const others = recent.matches.filter((m) => !matchById.has(m.id) && !archived.has(pairOf(m)));
    const started = [...ours, ...others.filter((m) => m.status !== "upcoming" && (m.end ?? m.date) >= from)];
    const body: RecentPage = {
      today,
      recent: started.sort((a, b) => b.date.localeCompare(a.date)),
      upcoming: others.filter((m) => m.status === "upcoming" && m.date >= today && m.date <= to).sort((a, b) => a.date.localeCompare(b.date)),
      checkedAt: recent.checkedAt,
    };
    res.set("Cache-Control", "public, max-age=60").json(body);
  });

  /** One search over everything, a few of each kind. */
  router.get("/search", (req, res) => {
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(60) }), req.query);
    const active = index.teams.filter((t) => t.lastPlayed >= activeSince).sort((a, b) => Number(b.kind === "international") - Number(a.kind === "international") || b.matches - a.matches);
    const today = todayInIndia();
    const ahead = recent.matches.filter((m) => m.status !== "finished" && (m.end ?? m.date) >= today).sort((a, b) => a.date.localeCompare(b.date));
    const none = queryWords(q).length === 0;
    const find = (loose: boolean): SiteSearch => {
      const pick = <T extends object>(items: T[], wordsOf: (item: T) => string[], most: number) => (none ? [] : search(items, q, wordsOf, { loose, best: true }).slice(0, most));
      return { similar: loose, teams: pick(active, teamText, 6), players: pick(players, playerText, 8), series: pick(index.series, seriesText, 6), upcoming: pick(ahead, matchText, 4), matches: pick(allResults(), matchText, 6) };
    };
    let body = find(false);
    if (!body.teams.length && !body.series.length && !body.upcoming.length && !body.matches.length && body.players.length < 3) {
      // "koli" is a real surname, but most fans mean Kohli. So few hits are followed by close spellings.
      const near = find(true);
      body = body.players.length ? { ...body, players: near.players } : near;
    }
    res.set("Cache-Control", "public, max-age=60").json(body);
  });

  router.get("/teams", (req, res) => {
    const { gender } = parse(ByGender, req.query);
    const teams = index.teams.filter((t) => t.gender === gender && t.lastPlayed >= activeSince).map((t) => ({ ...withRanks(t), form: latestOf(t).slice(0, 5).map((m) => m.outcome) }));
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
      recent: latestOf(team),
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
    const all = players.filter((p) => !gender || p.gender === gender);
    const exact = search(all, q, playerText, { best: true });
    const list = !queryWords(q).length ? all.filter((p) => p.lastPlayed >= activeSince) : exact.length < 3 ? search(all, q, playerText, { best: true, loose: true }) : exact;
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

  return { router, recent };
}
