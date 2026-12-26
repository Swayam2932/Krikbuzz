import { slug, teamId, type ArchiveIndex, type ArchiveInnings, type ArchiveMatch, type ArchiveScorecard, type CareerLine, type Format, type FormTable, type Gender, type Leader, type PlayerMatch, type PlayerProfile, type PointsTable, type SeriesDetail, type SeriesInfo, type SeriesKind, type TableRow, type TeamInfo } from "../../shared/archive";
import { formatOvers } from "../../shared/scoring";

/** The parts of a Cricsheet match file that we read. https://cricsheet.org/format/json/ */
export interface SourceMatch {
  info: {
    balls_per_over?: number;
    city?: string;
    dates: string[];
    event?: { name: string; match_number?: number; group?: string | number; stage?: string };
    gender: "male" | "female";
    match_type: string;
    outcome: { winner?: string; by?: { runs?: number; wickets?: number; innings?: number }; result?: string; method?: string; eliminator?: string; bowl_out?: string };
    overs?: number;
    player_of_match?: string[];
    players: Record<string, string[]>;
    registry?: { people?: Record<string, string> };
    season: string | number;
    team_type: "international" | "club";
    teams: [string, string];
    toss?: { winner: string; decision: string };
    venue?: string;
  };
  innings?: SourceInnings[];
}
interface SourceInnings {
  team: string;
  declared?: boolean;
  super_over?: boolean;
  target?: { runs?: number; overs?: number };
  overs?: { over: number; deliveries: SourceDelivery[] }[];
}
interface SourceDelivery {
  batter: string;
  bowler: string;
  non_striker: string;
  runs: { batter: number; extras: number; total: number; non_boundary?: boolean };
  extras?: { wides?: number; noballs?: number; byes?: number; legbyes?: number; penalty?: number };
  wickets?: { player_out: string; kind: string; fielders?: { name?: string }[] }[];
}

const LEAGUES =
  /premier league|big bash|super league|^SA20|super smash|the hundred|major league cricket|international league t20|t20 league|charlotte edwards|t20 blast|vitality blast|super kings|global t20|mzansi|ram slam|csa t20|t20 challenge/i;
const RENAMED: Record<string, string> = {
  "Royal Challengers Bangalore": "Royal Challengers Bengaluru",
  "Delhi Daredevils": "Delhi Capitals",
  "Kings XI Punjab": "Punjab Kings",
  "Rising Pune Supergiants": "Rising Pune Supergiant",
};
/** Bowlers get no credit for these. */
const NOT_BOWLER = new Set(["run out", "retired hurt", "retired not out", "retired out", "obstructing the field", "hit the ball twice", "timed out"]);
const NOT_OUT = new Set(["retired hurt", "retired not out"]);

const genderOf = (m: SourceMatch): Gender => (m.info.gender === "female" ? "women" : "men");

export function formatOf(m: SourceMatch): Format {
  const international = m.info.team_type === "international";
  switch (m.info.match_type) {
    case "Test":
      return "Test";
    case "ODI":
      return "ODI";
    case "T20":
    case "IT20":
      return international ? "T20I" : "T20";
    case "ODM":
      return "One-day";
    default:
      return "Multi-day";
  }
}

const seriesName = (m: SourceMatch) => m.info.event?.name ?? [...m.info.teams].map(team).sort().join(" v ");
const team = (name: string) => RENAMED[name] ?? name;
export const kindOf = (m: SourceMatch): SeriesKind => (m.info.team_type === "international" ? "international" : LEAGUES.test(seriesName(m)) ? "league" : "domestic");
export const seriesId = (m: SourceMatch) => `${slug(seriesName(m))}-${slug(String(m.info.season))}-${genderOf(m)}`;

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function resultText({ outcome }: SourceMatch["info"]): string {
  const method = outcome.method ? ` (${outcome.method === "D/L" ? "DLS" : outcome.method})` : "";
  if (outcome.winner) {
    const { innings, runs, wickets } = outcome.by ?? {};
    const by = innings ? `an innings and ${count(runs ?? 0, "run")}` : runs !== undefined ? count(runs, "run") : wickets !== undefined ? count(wickets, "wicket") : null;
    return `${team(outcome.winner)} won${by ? ` by ${by}` : ""}${method}`;
  }
  const decider = outcome.eliminator ?? outcome.bowl_out;
  if (outcome.result === "tie") return decider ? `Match tied, ${team(decider)} won the ${outcome.eliminator ? "super over" : "bowl-out"}` : `Match tied${method}`;
  if (outcome.result === "draw") return "Match drawn";
  return "No result";
}
const winnerOf = (m: SourceMatch) => {
  const { winner, eliminator, bowl_out } = m.info.outcome;
  const name = winner ?? eliminator ?? bowl_out;
  return name ? team(name) : null;
};

function dismissal(w: NonNullable<SourceDelivery["wickets"]>[number], bowler: string): string {
  const fielders = (w.fielders ?? []).map((f) => f.name).filter(Boolean).join("/");
  switch (w.kind) {
    case "bowled":
      return `b ${bowler}`;
    case "caught":
      return `c ${fielders || "sub"} b ${bowler}`;
    case "caught and bowled":
      return `c & b ${bowler}`;
    case "lbw":
      return `lbw b ${bowler}`;
    case "stumped":
      return `st ${fielders || "sub"} b ${bowler}`;
    case "run out":
      return fielders ? `run out (${fielders})` : "run out";
    case "hit wicket":
      return `hit wicket b ${bowler}`;
    default:
      return w.kind;
  }
}

function innings(source: SourceInnings, xi: string[], idOf: (name: string) => string | null, ballsPerOver: number): ArchiveInnings {
  const batting = new Map<string, ArchiveInnings["batting"][number]>();
  const bowling = new Map<string, ArchiveInnings["bowling"][number]>();
  const bat = (name: string) => {
    if (!batting.has(name)) batting.set(name, { id: idOf(name), name, out: null, runs: 0, balls: 0, fours: 0, sixes: 0 });
    return batting.get(name)!;
  };
  let runs = 0;
  let wickets = 0;
  let extras = 0;
  let legal = 0;
  for (const over of source.overs ?? []) {
    const bowlers = new Map<string, { legal: number; conceded: number }>();
    for (const d of over.deliveries) {
      const batter = bat(d.batter);
      bat(d.non_striker);
      if (!bowling.has(d.bowler)) bowling.set(d.bowler, { id: idOf(d.bowler), name: d.bowler, balls: 0, maidens: 0, runs: 0, wickets: 0 });
      const bowler = bowling.get(d.bowler)!;
      const wides = d.extras?.wides ?? 0;
      const noballs = d.extras?.noballs ?? 0;
      const isLegal = !wides && !noballs;
      const conceded = d.runs.batter + wides + noballs;
      runs += d.runs.total;
      extras += d.runs.extras;
      batter.runs += d.runs.batter;
      if (!wides) batter.balls += 1;
      if (d.runs.batter === 4 && !d.runs.non_boundary) batter.fours += 1;
      if (d.runs.batter === 6 && !d.runs.non_boundary) batter.sixes += 1;
      bowler.runs += conceded;
      if (isLegal) {
        bowler.balls += 1;
        legal += 1;
      }
      const spell = bowlers.get(d.bowler) ?? { legal: 0, conceded: 0 };
      bowlers.set(d.bowler, { legal: spell.legal + (isLegal ? 1 : 0), conceded: spell.conceded + conceded });
      for (const w of d.wickets ?? []) {
        bat(w.player_out).out = NOT_OUT.has(w.kind) ? null : dismissal(w, d.bowler);
        if (!NOT_OUT.has(w.kind)) wickets += 1;
        if (!NOT_BOWLER.has(w.kind)) bowler.wickets += 1;
      }
    }
    for (const [name, spell] of bowlers) if (spell.legal >= ballsPerOver && spell.conceded === 0) bowling.get(name)!.maidens += 1;
  }
  return {
    team: team(source.team),
    runs,
    wickets,
    overs: ballsPerOver === 6 ? formatOvers(legal) : `${Math.floor(legal / ballsPerOver)}.${legal % ballsPerOver}`,
    ...(source.declared ? { declared: true } : {}),
    batting: [...batting.values()],
    bowling: [...bowling.values()],
    extras,
    didNotBat: xi.filter((name) => !batting.has(name)).map((name) => ({ id: idOf(name), name })),
  };
}

export function scorecard(id: string, m: SourceMatch): ArchiveScorecard {
  const { info } = m;
  const people = info.registry?.people ?? {};
  const idOf = (name: string) => people[name] ?? null;
  const list = (m.innings ?? []).filter((i) => !i.super_over).map((i) => innings(i, info.players[i.team] ?? [], idOf, info.balls_per_over ?? 6));
  const format = formatOf(m);
  const { match_number: number, stage, group } = info.event ?? {};
  const bilateral = info.team_type === "international" && !group;
  const place = info.venue ?? "Venue not recorded";
  return {
    id,
    seriesId: seriesId(m),
    series: seriesName(m),
    gender: genderOf(m),
    format,
    label: stage ?? (number ? (bilateral ? `${ordinal(number)} ${format}` : `Match ${number}`) : format),
    date: info.dates[0]!,
    venue: info.city && !place.includes(info.city) ? `${place}, ${info.city}` : place,
    teams: [team(info.teams[0]), team(info.teams[1])],
    scores: list.map(({ team: name, runs, wickets, overs, declared }) => ({ team: name, runs, wickets, overs, ...(declared ? { declared } : {}) })),
    result: resultText(info),
    winner: winnerOf(m),
    toss: info.toss ? `${team(info.toss.winner)} chose to ${info.toss.decision === "bat" ? "bat" : "field"}` : null,
    playerOfMatch: info.player_of_match ?? [],
    innings: list,
  };
}

/** Balls an innings counts as for net run rate: the full quota when the side is all out. */
function rateBalls(inn: ArchiveInnings, quota: number) {
  const [overs = 0, balls = 0] = inn.overs.split(".").map(Number);
  return inn.wickets >= 10 ? quota : overs * 6 + balls;
}

/** Tables of the group games. Knock-outs do not count, and multi-day games use other points systems, so they get none. */
export function pointsTables(matches: { source: SourceMatch; card: ArchiveScorecard }[]): PointsTable[] {
  const groups = new Map<string, Map<string, TableRow & { for: number; faced: number; against: number; bowled: number }>>();
  for (const { source, card } of matches) {
    if (card.format === "Test" || card.format === "Multi-day") continue;
    const { stage, group } = source.info.event ?? {};
    if (stage && !/group|super|league|round robin/i.test(stage)) continue;
    const key = group !== undefined ? `Group ${String(group).replace(/^group /i, "")}` : (stage ?? "");
    const rows = groups.get(key) ?? new Map();
    groups.set(key, rows);
    const row = (name: string) => {
      if (!rows.has(name)) rows.set(name, { team: name, played: 0, won: 0, lost: 0, other: 0, points: 0, netRunRate: 0, for: 0, faced: 0, against: 0, bowled: 0 });
      return rows.get(name)!;
    };
    for (const name of card.teams) {
      const r = row(name);
      r.played += 1;
      if (!card.winner) {
        r.other += 1;
        r.points += 1;
      } else if (card.winner === name) {
        r.won += 1;
        r.points += 2;
      } else r.lost += 1;
    }
    const [first, second] = card.innings;
    if (!first || !second || source.info.outcome.result === "no result") continue;
    const target = source.innings?.filter((i) => !i.super_over)[1]?.target;
    const quota = (source.info.overs ?? 20) * 6;
    const reduced = source.info.outcome.method && target?.runs && target.overs;
    const chase = target?.overs ? toBalls(target.overs) : quota;
    const firstRuns = reduced ? target.runs! - 1 : first.runs;
    const firstBalls = reduced ? chase : rateBalls(first, quota);
    const secondBalls = rateBalls(second, chase);
    const a = row(first.team);
    const b = row(second.team);
    a.for += firstRuns;
    a.faced += firstBalls;
    a.against += second.runs;
    a.bowled += secondBalls;
    b.for += second.runs;
    b.faced += secondBalls;
    b.against += firstRuns;
    b.bowled += firstBalls;
  }
  return [...groups]
    .filter(([, rows]) => rows.size > 2)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, rows]) => ({
      name: name || null,
      rows: [...rows.values()]
        .map(({ for: scored, faced, against, bowled, ...r }) => ({
          ...r,
          netRunRate: faced && bowled ? Math.round(((scored * 6) / faced - (against * 6) / bowled) * 1000) / 1000 : 0,
        }))
        .sort((x, y) => y.points - x.points || y.won - x.won || y.netRunRate - x.netRunRate),
    }));
}
const toBalls = (overs: number) => Math.floor(overs) * 6 + Math.round((overs % 1) * 10);

function leaders(cards: ArchiveScorecard[], limit: number): { runs: Leader[]; wickets: Leader[] } {
  const runs = new Map<string, Leader>();
  const wickets = new Map<string, Leader>();
  const add = (map: Map<string, Leader>, p: { id: string | null; name: string }, teamName: string, value: number, seen: Set<string>) => {
    const key = p.id ?? p.name;
    const row = map.get(key) ?? { id: p.id, name: p.name, team: teamName, matches: 0, value: 0 };
    row.value += value;
    row.team = teamName;
    if (!seen.has(key)) row.matches += 1;
    seen.add(key);
    map.set(key, row);
  };
  for (const card of cards) {
    const batted = new Set<string>();
    const bowled = new Set<string>();
    for (const inn of card.innings) {
      const other = card.teams.find((t) => t !== inn.team) ?? inn.team;
      for (const b of inn.batting) add(runs, b, inn.team, b.runs, batted);
      for (const b of inn.bowling) add(wickets, b, other, b.wickets, bowled);
    }
  }
  const top = (map: Map<string, Leader>) => [...map.values()].filter((l) => l.value > 0).sort((a, b) => b.value - a.value || a.matches - b.matches || a.name.localeCompare(b.name)).slice(0, limit);
  return { runs: top(runs), wickets: top(wickets) };
}

function tally(cards: ArchiveScorecard[]): string[] {
  const teams = [...new Set(cards.flatMap((c) => c.teams))];
  if (teams.length !== 2) return [];
  return [...new Set(cards.map((c) => c.format))].map((format) => {
    const games = cards.filter((c) => c.format === format);
    const wins = teams.map((t) => ({ t, n: games.filter((g) => g.winner === t).length })).sort((a, b) => b.n - a.n);
    const rest = games.filter((g) => !g.winner).length;
    return `${format}: ${wins.map((w) => `${w.t} ${w.n}`).join(", ")}${rest ? `, drawn or no result ${rest}` : ""}`;
  });
}

const emptyLine = (format: string): CareerLine => ({ format, matches: 0, innings: 0, notOuts: 0, runs: 0, high: 0, highNotOut: false, faced: 0, hundreds: 0, fifties: 0, fours: 0, sixes: 0, catches: 0, balls: 0, conceded: 0, wickets: 0, best: null, fiveFors: 0 });
const BIG_LEAGUES: Record<string, string> = { "Indian Premier League": "IPL", "Women's Premier League": "WPL" };
const LINE_ORDER = ["Test", "ODI", "T20I", "T20", "IPL", "WPL", "One-day", "Multi-day"];

interface Person extends Omit<PlayerProfile, "career" | "teams" | "fullName"> {
  career: Map<string, CareerLine>;
  /** Team name and the last day it was played for. */
  teams: Map<string, string>;
}

/** World Cups and the IPL are known by their year, other series by their season: "Indian Premier League 2008", "Big Bash League 2026-27". */
const seriesTitle = (name: string, season: string, end: string) =>
  `${name} ${/^ICC (?!.*(League 2|Championship$))|^(Indian|Women's) Premier League$/.test(name) ? end.slice(0, 4) : season.replace("/", "-")}`;

/** Reads matches one at a time, so the whole of Cricsheet fits in memory, then writes out the archive. */
export class Builder {
  private people = new Map<string, Person>();
  private kept: { source: Pick<SourceMatch, "info"> & { innings?: SourceInnings[] }; card: ArchiveScorecard; kind: SeriesKind; season: string }[] = [];
  /** Everyone in a match with a scorecard page gets a profile, so no link from a scorecard is dead. */
  private shown = new Set<string>();
  private seen = 0;
  private upTo = "";

  /** `keep` decides whether the match gets a scorecard page. Every match counts towards careers. */
  add(id: string, source: SourceMatch, keep: boolean) {
    const card = scorecard(id, source);
    this.seen += 1;
    if (card.date > this.upTo) this.upTo = card.date;
    this.careers(source, card);
    if (!keep) return;
    for (const person of Object.values(source.info.registry?.people ?? {})) this.shown.add(person);
    // Only the target is needed again, for net run rate. Dropping the balls saves most of the memory.
    const slim = source.innings?.map(({ overs: _overs, ...rest }) => rest);
    this.kept.push({ source: { info: source.info, innings: slim }, card, kind: kindOf(source), season: String(source.info.season) });
  }

  private careers(source: SourceMatch, card: ArchiveScorecard) {
    const ids = source.info.registry?.people ?? {};
    const league = source.info.event ? BIG_LEAGUES[source.info.event.name] : undefined;
    const formats = [card.format, ...(league ? [league] : [])];
    const catches = new Map<string, number>();
    for (const inn of source.innings ?? [])
      if (!inn.super_over)
        for (const over of inn.overs ?? [])
          for (const d of over.deliveries)
            for (const w of d.wickets ?? []) {
              const taker = w.kind === "caught and bowled" ? d.bowler : w.kind === "caught" ? w.fielders?.[0]?.name : undefined;
              if (taker) catches.set(taker, (catches.get(taker) ?? 0) + 1);
            }
    for (const [sourceTeam, xi] of Object.entries(source.info.players)) {
      const side = team(sourceTeam);
      for (const name of xi) {
        const id = ids[name];
        if (!id) continue;
        const person: Person = this.people.get(id) ?? { id, name, gender: card.gender, teams: new Map(), lastPlayed: "", career: new Map(), recent: [] };
        this.people.set(id, person);
        if (card.date >= person.lastPlayed) {
          person.lastPlayed = card.date;
          person.name = name;
        }
        if (card.date >= (person.teams.get(side) ?? "")) person.teams.set(side, card.date);
        const bats = card.innings.flatMap((i) => i.batting.filter((b) => b.name === name));
        const spells = card.innings.flatMap((i) => i.bowling.filter((b) => b.name === name));
        for (const format of formats) {
          const line = person.career.get(format) ?? emptyLine(format);
          person.career.set(format, line);
          line.matches += 1;
          line.catches += catches.get(name) ?? 0;
          for (const b of bats) {
            line.innings += 1;
            if (!b.out) line.notOuts += 1;
            line.runs += b.runs;
            line.faced += b.balls;
            line.fours += b.fours;
            line.sixes += b.sixes;
            if (b.runs >= 100) line.hundreds += 1;
            else if (b.runs >= 50) line.fifties += 1;
            if (b.runs > line.high || (b.runs === line.high && !b.out)) {
              line.high = b.runs;
              line.highNotOut = !b.out;
            }
          }
          for (const s of spells) {
            line.balls += s.balls;
            line.conceded += s.runs;
            line.wickets += s.wickets;
            if (s.wickets >= 5) line.fiveFors += 1;
            if (!line.best || s.wickets > line.best[0] || (s.wickets === line.best[0] && s.runs < line.best[1])) line.best = [s.wickets, s.runs];
          }
        }
        const played: PlayerMatch = {
          matchId: card.id,
          date: card.date,
          format: card.format,
          against: card.teams.find((t) => t !== side) ?? "",
          bat: bats.length ? bats.map((b) => `${b.runs}${b.out ? "" : "*"} (${b.balls})`).join(", ") : null,
          bowl: spells.length ? spells.map((s) => `${s.wickets}/${s.runs}`).join(", ") : null,
        };
        person.recent.push(played);
        if (person.recent.length > 24) person.recent = latest(person.recent, 8);
      }
    }
  }

  /** `fullNames` maps a player id to every way Cricsheet has seen the name written. */
  finish(fullNames: Map<string, string[]>): { index: ArchiveIndex; details: Map<string, SeriesDetail>; players: PlayerProfile[] } {
    const kept = this.kept.sort((a, b) => a.card.date.localeCompare(b.card.date) || Number(a.card.id) - Number(b.card.id));
    const bySeries = Map.groupBy(kept, (k) => k.card.seriesId);
    const details = new Map<string, SeriesDetail>();
    const series: SeriesInfo[] = [];
    for (const [id, list] of bySeries) {
      const cards = list.map((l) => l.card);
      const end = list.map((l) => l.source.info.dates.at(-1)!).sort().at(-1)!;
      const title = seriesTitle(cards[0]!.series, list[0]!.season, end);
      details.set(id, { tables: pointsTables(list), tally: tally(cards), ...leaders(cards, 10), scorecards: [...cards].reverse() });
      series.push({
        id,
        name: title,
        season: list[0]!.season,
        gender: cards[0]!.gender,
        kind: list[0]!.kind,
        formats: [...new Set(cards.map((c) => c.format))],
        start: cards[0]!.date,
        end,
        matches: cards.length,
        teams: [...new Set(cards.flatMap((c) => c.teams))].sort(),
      });
    }
    const teams = this.teams(kept, shiftYear(this.upTo, -1));
    const titles = new Map(series.map((s) => [s.id, s.name]));
    for (const { card } of kept) card.series = titles.get(card.seriesId)!;
    series.sort((a, b) => b.end.localeCompare(a.end) || a.name.localeCompare(b.name));

    const yearAgo = shiftYear(this.upTo, -1);
    const matches: ArchiveMatch[] = kept.map(({ card: { toss: _t, playerOfMatch: _p, innings: _i, ...rest } }) => rest).reverse();
    const form: FormTable[] = (["men", "women"] as const).flatMap((gender) =>
      (["Test", "ODI", "T20I", "T20"] as const).map((format) => ({
        gender,
        format,
        since: yearAgo,
        ...leaders(kept.map((k) => k.card).filter((c) => c.gender === gender && c.format === format && c.date > yearAgo), 20),
      })),
    ).filter((f) => f.runs.length > 0);

    const players = [...this.people.values()]
      .filter((p) => this.shown.has(p.id) || ["Test", "ODI", "T20I", "IPL", "WPL"].some((f) => p.career.has(f)))
      .map(({ career, teams, ...p }): PlayerProfile => ({
        ...p,
        fullName: fullName(p.name, fullNames.get(p.id) ?? []),
        teams: [...teams].sort(([, a], [, b]) => b.localeCompare(a)).map(([name]) => name),
        career: [...career.values()].sort((a, b) => LINE_ORDER.indexOf(a.format) - LINE_ORDER.indexOf(b.format)),
        recent: latest(p.recent, 8),
      }));
    return { index: { upTo: this.upTo, careerMatches: this.seen, series, matches, teams, form }, details, players };
  }

  private teams(kept: Builder["kept"], since: string): TeamInfo[] {
    const teams = new Map<string, TeamInfo & { faces: Map<string, { id: string; name: string; matches: number }> }>();
    for (const { card, source, kind } of [...kept].reverse()) {
      for (const [sourceTeam, xi] of Object.entries(source.info.players)) {
        const name = team(sourceTeam);
        const id = teamId(name, card.gender);
        const t: TeamInfo & { faces: Map<string, { id: string; name: string; matches: number }> } = teams.get(id) ?? {
          id, name, gender: card.gender, kind, competition: kind === "international" ? null : card.series,
          matches: 0, won: 0, lost: 0, lastPlayed: card.date, form: [], squad: [], faces: new Map(),
        };
        teams.set(id, t);
        // A side that plays in both a league and another event belongs with its league.
        if (kind === "league" && t.kind === "domestic") Object.assign(t, { kind, competition: card.series });
        t.matches += 1;
        if (card.winner === name) t.won += 1;
        else if (card.winner) t.lost += 1;
        if (t.form.length < 5) t.form.push(card.winner === name ? "W" : card.winner ? "L" : "D");
        if (card.date <= since) continue;
        for (const player of xi) {
          const pid = source.info.registry?.people?.[player];
          if (!pid) continue;
          const face = t.faces.get(pid) ?? { id: pid, name: player, matches: 0 };
          face.matches += 1;
          t.faces.set(pid, face);
        }
      }
    }
    return [...teams.values()]
      .map(({ faces, ...t }) => ({ ...t, squad: [...faces.values()].sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name)).slice(0, 30) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}

const latest = (list: PlayerMatch[], n: number) => [...list].sort((a, b) => b.date.localeCompare(a.date)).slice(0, n);
export function shiftYear(date: string, years: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString().slice(0, 10);
}

/** "V Kohli" with the variant "Virat Kohli" becomes "Virat Kohli". Only a variant with the same surname and first letter is used. */
export function fullName(name: string, variants: string[]): string {
  const parts = name.split(" ");
  const surname = parts.at(-1)!.toLowerCase();
  const fits = variants.filter((v) => {
    const p = v.split(" ");
    return p.length >= 2 && p.length <= 3 && p.at(-1)!.toLowerCase() === surname && p[0]!.length > 2 && p[0] !== p[0]!.toUpperCase() && p[0]![0] === name[0];
  });
  return fits.sort((a, b) => a.split(" ").length - b.split(" ").length || a.length - b.length)[0] ?? name;
}
