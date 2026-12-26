import { FULL_MEMBERS, teamId, type ArchiveScorecard, type Format, type Gender, type HeadToHead, type Outcome, type SeriesKind, type Tally, type TeamDetail, type TeamInfo, type TeamInsight, type TeamPhase, type TeamPlayer, type TeamRecord, type TeamTotal } from "../../shared/archive";
import { shiftYear, team as currentName, type SourceMatch } from "./convert";

const PHASES: Partial<Record<Format, { name: TeamPhase["name"]; from: number; to: number }[]>> = {
  T20I: [
    { name: "Powerplay", from: 1, to: 6 },
    { name: "Middle overs", from: 7, to: 15 },
    { name: "Death overs", from: 16, to: 20 },
  ],
  ODI: [
    { name: "Powerplay", from: 1, to: 10 },
    { name: "Middle overs", from: 11, to: 40 },
    { name: "Death overs", from: 41, to: 50 },
  ],
};
PHASES.T20 = PHASES.T20I;
PHASES["One-day"] = PHASES.ODI;
const QUOTA: Partial<Record<Format, number>> = { T20I: 20, T20: 20, ODI: 50, "One-day": 50 };

interface Side {
  team: string;
  runs: number;
  wickets: number;
  /** Runs and legal balls in each phase, for full-length matches only. */
  phases: { runs: number; balls: number }[] | null;
}
interface Entry {
  id: string;
  date: string;
  gender: Gender;
  format: Format;
  kind: SeriesKind;
  competition: string;
  teams: [string, string];
  winner: string | null;
  host: string | null;
  sides: Side[];
  /** Nobody lost overs to rain, so totals can be compared. */
  full: boolean;
  /** Set for matches with a scorecard page. */
  card: ArchiveScorecard | null;
  players: Record<string, { id: string; name: string }[]>;
}

const outcome = (m: Entry, team: string): Outcome => (m.winner === team ? "W" : m.winner ? "L" : "D");
const opponent = (m: Entry, team: string) => m.teams.find((t) => t !== team) ?? team;
const tally = (matches: Entry[], team: string): Tally => ({
  played: matches.length,
  won: matches.filter((m) => m.winner === team).length,
  lost: matches.filter((m) => m.winner && m.winner !== team).length,
});
const share = (t: Tally) => (t.played ? t.won / t.played : 0);
const sum = <T>(list: T[], value: (item: T) => number) => list.reduce((n, item) => n + value(item), 0);
const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;
const isFull = (name: string) => FULL_MEMBERS.includes(name);
const longGame = (format: Format) => format === "Test" || format === "Multi-day";

/** Collects every match, then works out what each team is good and bad at. */
export class TeamBook {
  private entries: Entry[] = [];

  add(source: SourceMatch, card: ArchiveScorecard, kind: SeriesKind, keep: boolean) {
    const { info } = source;
    const quota = QUOTA[card.format];
    const full = !quota || (info.overs === quota && (info.balls_per_over ?? 6) === 6 && !info.outcome.method && info.outcome.result !== "no result");
    const phases = PHASES[card.format];
    const played = (source.innings ?? []).filter((i) => !i.super_over);
    const host = /tour of (.+)$/.exec(card.series)?.[1];
    this.entries.push({
      id: card.id,
      date: card.date,
      gender: card.gender,
      format: card.format,
      kind,
      competition: card.series,
      teams: card.teams,
      winner: card.winner,
      host: host && card.teams.includes(host) ? host : null,
      full,
      sides: card.innings.map((inn, i) => ({
        team: inn.team,
        runs: inn.runs,
        wickets: inn.wickets,
        phases:
          full && phases
            ? phases.map(({ from, to }) => {
                const balls = (played[i]?.overs ?? []).filter((o) => o.over + 1 >= from && o.over + 1 <= to).flatMap((o) => o.deliveries);
                return { runs: sum(balls, (d) => d.runs.total), balls: balls.filter((d) => !d.extras?.wides && !d.extras?.noballs).length };
              })
            : null,
      })),
      card: keep ? card : null,
      players: keep
        ? Object.fromEntries(
            Object.entries(info.players).map(([side, xi]) => [
              currentName(side),
              xi.flatMap((name) => {
                const id = info.registry?.people?.[name];
                return id ? [{ id, name }] : [];
              }),
            ]),
          )
        : {},
    });
  }

  finish(since: string): { teams: TeamInfo[]; details: Map<string, TeamDetail> } {
    this.entries.sort((a, b) => b.date.localeCompare(a.date) || Number(b.id) - Number(a.id));
    const byTeam = new Map<string, Entry[]>();
    for (const m of this.entries)
      for (const name of new Set(m.teams)) {
        const id = teamId(name, m.gender);
        const list = byTeam.get(id) ?? [];
        list.push(m);
        byTeam.set(id, list);
      }
    const year = this.entries.filter((m) => m.date > since);
    const teams: TeamInfo[] = [];
    const details = new Map<string, TeamDetail>();
    for (const [id, all] of byTeam) {
      const kept = all.filter((m) => m.card);
      if (!kept.length) continue;
      const name = all[0]!.teams.find((t) => teamId(t, all[0]!.gender) === id)!;
      const international = kept.find((m) => m.kind === "international");
      const home = international ?? kept.find((m) => m.kind === "league") ?? kept[0]!;
      const now = all.filter((m) => m.date > since);
      teams.push({
        id,
        name,
        gender: home.gender,
        kind: home.kind,
        competition: home.kind === "international" ? null : home.competition,
        matches: now.length,
        won: tally(now, name).won,
        lost: tally(now, name).lost,
        lastPlayed: all[0]!.date,
        form: all.slice(0, 5).map((m) => outcome(m, name)),
      });
      const records = [...new Set(now.map((m) => m.format))].map((format) => record(name, format, home, all, year, since));
      records.sort((a, b) => FORMAT_ORDER.indexOf(a.format) - FORMAT_ORDER.indexOf(b.format));
      const headToHead = records.map(({ format }) => meetings(name, all.filter((m) => m.format === format), format));
      const players = squad(name, now);
      details.set(id, {
        since,
        records,
        headToHead,
        players,
        insights: insights(name, records, players, all, since),
        recent: kept.slice(0, 10).map((m) => ({ matchId: m.id, date: m.date, format: m.format, against: opponent(m, name), outcome: outcome(m, name), result: m.card!.result })),
      });
    }
    return { teams: teams.sort((a, b) => a.name.localeCompare(b.name)), details };
  }
}

const FORMAT_ORDER: Format[] = ["Test", "ODI", "T20I", "T20", "One-day", "Multi-day"];

function record(name: string, format: Format, home: Entry, all: Entry[], year: Entry[], since: string): TeamRecord {
  const mine = all.filter((m) => m.format === format);
  const now = mine.filter((m) => m.date > since);
  // Like is compared with like: full members with each other, a league side with its league.
  const fullMember = home.kind === "international" && isFull(name);
  const league = home.kind === "league" && format === "T20" ? home.competition : null;
  const comparable = (m: Entry) =>
    m.format === format &&
    m.gender === home.gender &&
    (fullMember ? m.teams.every(isFull) : league ? m.competition === league : home.kind === "international" ? m.kind === "international" && !m.teams.every(isFull) : m.competition === (now[0]?.competition ?? ""));
  const pool = year.filter(comparable);
  const own = now.filter(comparable);
  const pick = (sides: Side[], i: number) => {
    const cells = sides.flatMap((s) => (s.phases ? [s.phases[i]!] : []));
    return { rate: (sum(cells, (c) => c.runs) * 6) / (sum(cells, (c) => c.balls) || 1), innings: cells.filter((c) => c.balls).length };
  };
  const ours = own.flatMap((m) => m.sides.filter((s) => s.team === name));
  const theirs = own.flatMap((m) => m.sides.filter((s) => s.team !== name));
  const everyone = pool.flatMap((m) => m.sides);
  const phases = (PHASES[format] ?? []).flatMap((p, i): TeamPhase[] => {
    const [scored, conceded, average] = [ours, theirs, everyone].map((s) => pick(s, i)) as [ReturnType<typeof pick>, ReturnType<typeof pick>, ReturnType<typeof pick>];
    if (Math.min(scored.innings, conceded.innings) < 5) return [];
    return [{ name: p.name, overs: `${p.from}-${p.to}`, scored: round(scored.rate, 2), conceded: round(conceded.rate, 2), average: round(average.rate, 2) }];
  });
  const wicketRate = (sides: Side[]) => round(sum(sides, (s) => s.runs) / (sum(sides, (s) => s.wickets) || 1));
  const first = own.filter((m) => m.full && m.sides[0]?.team === name).map((m) => m.sides[0]!.runs);
  const allFirst = pool.filter((m) => m.full && m.sides.length > 1).map((m) => m.sides[0]!.runs);
  const totals = now.flatMap((m) => (m.full ? m.sides.filter((s) => s.team === name).map((s) => ({ m, s })) : []));
  const total = (t: (typeof totals)[number] | undefined): TeamTotal | null => (t ? { runs: t.s.runs, wickets: t.s.wickets, against: opponent(t.m, name), matchId: t.m.id } : null);
  const decided = now.filter((m) => !longGame(format) && m.sides.length > 1);
  return {
    format,
    ...tally(now, name),
    before: tally(mine.filter((m) => m.date <= since && m.date > shiftYear(since, -1)), name),
    battingFirst: tally(decided.filter((m) => m.sides[0]!.team === name), name),
    chasing: tally(decided.filter((m) => m.sides[0]!.team !== name), name),
    home: tally(now.filter((m) => m.host === name), name),
    away: tally(now.filter((m) => m.host && m.host !== name), name),
    firstTotal: longGame(format) || first.length < 3 ? null : { team: Math.round(sum(first, (n) => n) / first.length), average: Math.round(sum(allFirst, (n) => n) / allFirst.length), innings: first.length },
    perWicket: ours.length < 3 || !theirs.length ? null : { scored: wicketRate(ours), conceded: wicketRate(theirs), average: wicketRate(everyone) },
    highest: total([...totals].sort((a, b) => b.s.runs - a.s.runs)[0]),
    // Only an all-out total says something about how low a side can fall.
    lowest: total(totals.filter((t) => t.s.wickets >= 10).sort((a, b) => a.s.runs - b.s.runs)[0]),
    phases,
    peers: fullMember ? "full members" : (league ?? (home.kind === "international" ? "teams outside the full members" : (now[0]?.competition ?? ""))),
  };
}

function meetings(name: string, matches: Entry[], format: Format): TeamDetail["headToHead"][number] {
  const rows = [...Map.groupBy(matches, (m) => opponent(m, name))].map(([rival, list]): HeadToHead => ({
    opponent: rival,
    ...tally(list, name),
    form: list.slice(0, 5).map((m) => outcome(m, name)),
    last: list[0]!.date,
  }));
  const rank = (r: HeadToHead) => (isFull(name) && isFull(r.opponent) ? 0 : 1);
  return { format, since: matches.at(-1)!.date, rows: rows.sort((a, b) => rank(a) - rank(b) || b.played - a.played || b.last.localeCompare(a.last)).slice(0, 15) };
}

function squad(name: string, matches: Entry[]): TeamPlayer[] {
  const people = new Map<string, TeamPlayer & { keeper: number }>();
  for (const m of matches) {
    if (!m.card) continue;
    const stumped = new Set(m.card.innings.filter((i) => i.team !== name).flatMap((i) => i.batting.flatMap((b) => /^st (.+?) b /.exec(b.out ?? "")?.[1] ?? [])));
    for (const { id, name: player } of m.players[name] ?? []) {
      const p = people.get(id) ?? { id, name: player, role: "Batter", matches: 0, formats: [], keeper: 0 };
      people.set(id, p);
      p.matches += 1;
      if (stumped.has(player)) p.keeper += 1;
      let line = p.formats.find((f) => f.format === m.format);
      if (!line) p.formats.push((line = { format: m.format, matches: 0, innings: 0, notOuts: 0, runs: 0, faced: 0, wickets: 0, balls: 0, conceded: 0 }));
      line.matches += 1;
      for (const inn of m.card.innings) {
        for (const b of inn.team === name ? inn.batting.filter((x) => x.id === id) : []) {
          line.innings += 1;
          if (!b.out) line.notOuts += 1;
          line.runs += b.runs;
          line.faced += b.balls;
        }
        for (const b of inn.team !== name ? inn.bowling.filter((x) => x.id === id) : []) {
          line.wickets += b.wickets;
          line.balls += b.balls;
          line.conceded += b.runs;
        }
      }
    }
  }
  return [...people.values()].map(({ keeper, ...p }) => ({ ...p, role: roleOf(p, keeper) })).sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name));
}

/** Cricsheet does not record roles, so they are read from what the player did in the last year. */
function roleOf(p: TeamPlayer, stumpings: number): TeamPlayer["role"] {
  if (stumpings) return "Wicket-keeper";
  const bowled = sum(p.formats, (f) => f.balls) / p.matches;
  const runs = sum(p.formats, (f) => f.runs) / (sum(p.formats, (f) => f.innings) || 1);
  if (bowled < 6) return "Batter";
  return runs >= 15 ? "All-rounder" : "Bowler";
}

const percent = (t: Tally) => `${Math.round(share(t) * 100)}%`;
const won = (t: Tally) => `won ${t.won} of ${t.played}`;

/** Plain sentences about what stands out, each backed by at least five matches or innings. Biggest first. */
export function insights(name: string, records: TeamRecord[], players: TeamPlayer[], all: { date: string; format: Format; teams: [string, string]; winner: string | null }[], since: string): TeamInsight[] {
  const found: (TeamInsight & { size: number; topic: string })[] = [];
  const add = (topic: string, format: Format, good: boolean, size: number, text: string) => found.push({ topic, format, good, size, text });
  for (const r of records) {
    const f = `${r.format}${r.format.endsWith("day") ? " matches" : "s"}`;
    const vs = r.peers === "full members" ? "against other full members" : r.peers.startsWith("teams") ? `among ${r.peers}` : `in the ${r.peers}`;
    if (r.played >= 8) {
      const rate = share(r);
      if (rate >= 0.65) add("results", r.format, true, rate - 0.4, `Wins often in ${f}: ${won(r)} in the last year.`);
      if (rate <= 0.35) add("results", r.format, false, 0.6 - rate, `Struggles for wins in ${f}: ${won(r)} in the last year.`);
      if (r.before.played >= 8 && Math.abs(rate - share(r.before)) >= 0.2)
        add("trend", r.format, rate > share(r.before), Math.abs(rate - share(r.before)), `${rate > share(r.before) ? "Improving" : "Slipping"} in ${f}: wins went from ${percent(r.before)} to ${percent(r)} in a year.`);
    }
    if (Math.min(r.battingFirst.played, r.chasing.played) >= 5) {
      const gap = share(r.chasing) - share(r.battingFirst);
      if (Math.abs(gap) >= 0.25) {
        const [better, worse] = gap > 0 ? (["chasing", "batting first"] as const) : (["batting first", "chasing"] as const);
        const [b, w] = gap > 0 ? [r.chasing, r.battingFirst] : [r.battingFirst, r.chasing];
        const good = share(w) >= 0.4;
        add("toss", r.format, good, Math.abs(gap), good ? `Better ${better} in ${f}: ${won(b)}, against ${w.won} of ${w.played} ${worse}.` : `Weaker ${worse} in ${f}: ${won(w)}, against ${b.won} of ${b.played} ${better}.`);
      }
    }
    if (Math.min(r.home.played, r.away.played) >= 5 && Math.abs(share(r.home) - share(r.away)) >= 0.3) {
      const homeBetter = share(r.home) > share(r.away);
      add("venue", r.format, !homeBetter, Math.abs(share(r.home) - share(r.away)), homeBetter ? `Much weaker away in ${f}: ${won(r.away)} away, against ${r.home.won} of ${r.home.played} at home.` : `Travels well in ${f}: ${won(r.away)} away, against ${r.home.won} of ${r.home.played} at home.`);
    }
    for (const p of r.phases) {
      const phase = p.name === "Middle overs" ? "in the middle overs" : p.name === "Powerplay" ? "in the powerplay" : "at the death";
      const bat = (p.scored - p.average) / p.average;
      const bowl = (p.average - p.conceded) / p.average;
      if (Math.abs(bat) >= 0.06) add("bat", r.format, bat > 0, Math.abs(bat) * 3, `${bat > 0 ? "Scores fast" : "Scores slowly"} ${phase} in ${f}: ${p.scored.toFixed(1)} an over, where the average ${vs} is ${p.average.toFixed(1)}.`);
      if (Math.abs(bowl) >= 0.06) add("bowl", r.format, bowl > 0, Math.abs(bowl) * 3, `${bowl > 0 ? "Hard to score off" : "Leaks runs"} ${phase} in ${f}: ${p.conceded.toFixed(1)} an over, where the average ${vs} is ${p.average.toFixed(1)}.`);
    }
    if (longGame(r.format) && r.perWicket && r.played >= 5) {
      const { scored, conceded, average } = r.perWicket;
      if (Math.abs(scored - average) / average >= 0.12) add("bat", r.format, scored > average, Math.abs(scored - average) / average, `${scored > average ? "Strong" : "Fragile"} batting in ${f}: ${scored} runs per wicket, where the average ${vs} is ${average}.`);
      if (Math.abs(conceded - average) / average >= 0.12) add("bowl", r.format, conceded < average, Math.abs(conceded - average) / average, `${conceded < average ? "Strong" : "Expensive"} bowling in ${f}: a wicket every ${conceded} runs, where the average ${vs} is ${average}.`);
    }
    // A run of three or more against one opponent, still going within the last year.
    for (const [rival, list] of Map.groupBy(all.filter((m) => m.format === r.format), (m) => m.teams.find((t) => t !== name) ?? "")) {
      if (list[0]!.date <= since || (isFull(name) && !isFull(rival))) continue;
      const first = list[0]!.winner;
      if (!first) continue;
      const until = list.findIndex((m) => m.winner !== first);
      const streak = until < 0 ? list.length : until;
      if (streak >= 4) add("rival", r.format, first === name, Math.min(streak, 10) / 14, `Has ${first === name ? "won" : "lost"} the last ${streak} ${f} against ${rival}.`);
    }
    if (r.played >= 8 && !longGame(r.format)) {
      const lines = players.flatMap((p) => p.formats.filter((l) => l.format === r.format).map((l) => ({ p, l })));
      const runs = sum(lines, (x) => x.l.runs);
      const top = lines.sort((a, b) => b.l.runs - a.l.runs)[0];
      if (top && runs && top.l.runs / runs >= 0.22)
        add("reliance", r.format, false, top.l.runs / runs, `Leans on {${top.p.id}|${top.p.name}} in ${f}: ${Math.round((top.l.runs / runs) * 100)}% of the team's runs off the bat.`);
    }
  }
  // One sentence per topic and format, so four variations of one fact do not crowd the rest out.
  const seen = new Set<string>();
  const best = found
    .sort((a, b) => b.size - a.size)
    .filter(({ topic, format, good }) => {
      const key = `${topic} ${format} ${good}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return [true, false].flatMap((good) => best.filter((i) => i.good === good).slice(0, 5)).map(({ good, format, text }) => ({ good, format, text }));
}
