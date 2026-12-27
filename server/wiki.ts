import type { Format, Gender, InningsLine, RecentMatch, SeriesKind } from "../shared/archive";
import { startOf } from "./zones";

/** Reads match results out of the source text of Wikipedia's cricket pages. Nothing here touches the network. */
export interface WikiPage {
  title: string;
  text: string;
}
export interface PageInfo {
  title: string;
  series: string;
  kind: SeriesKind;
  gender: Gender;
  /** Used when the page does not say it for each match. */
  format: Format;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH = `(${MONTHS.join("|")})`;

const TEAMS: Record<string, string> = {
  AFG: "Afghanistan", ARG: "Argentina", AUS: "Australia", AUT: "Austria", BAN: "Bangladesh", BHR: "Bahrain", BHU: "Bhutan", BUL: "Bulgaria", CAM: "Cambodia", CAN: "Canada", CHN: "China", CRC: "Costa Rica",
  DEN: "Denmark", ENG: "England", FLK: "Falkland Islands", GAM: "Gambia", HK: "Hong Kong", IDN: "Indonesia", IND: "India", IRE: "Ireland", ITA: "Italy", JER: "Jersey", JPN: "Japan", KEN: "Kenya", KOR: "South Korea",
  KUW: "Kuwait", LES: "Lesotho", MAS: "Malaysia", MDV: "Maldives", MEX: "Mexico", MGL: "Mongolia", MLI: "Mali", MOZ: "Mozambique", MYA: "Myanmar", NAM: "Namibia", NED: "Netherlands", NEP: "Nepal", NGA: "Nigeria",
  NZ: "New Zealand", NZL: "New Zealand", OMA: "Oman", PAK: "Pakistan", PHI: "Philippines", PNG: "Papua New Guinea", QAT: "Qatar", ROM: "Romania", RSA: "South Africa", RWA: "Rwanda", SA: "South Africa", SAU: "Saudi Arabia",
  SCO: "Scotland", SHL: "St Helena", SIN: "Singapore", SL: "Sri Lanka", SRI: "Sri Lanka", SWE: "Sweden", THA: "Thailand", UAE: "United Arab Emirates", UGA: "Uganda", USA: "United States of America", UZB: "Uzbekistan",
  WIN: "West Indies", ZAM: "Zambia", ZIM: "Zimbabwe",
};
/** New Zealand's domestic sides have their own template. */
const NZ_TEAMS: Record<string, string> = { AA: "Auckland", CK: "Canterbury", CS: "Central Districts", ND: "Northern Districts", OV: "Otago", WF: "Wellington" };

const strip = (text: string) => text.replace(/<!--.*?-->/gs, "").replace(/<ref[^>]*\/>/g, "").replace(/<ref[^>]*>.*?<\/ref>/gs, "");
const words = (text: string) =>
  text
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\S+ ([^\]]*)\]/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/'{2,}/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function teamName(value: string): string | null {
  const nz = /\{\{cr\w*-NZ\w*\|(\w+)/.exec(value);
  if (nz) return NZ_TEAMS[nz[1]!] ?? null;
  const code = /\{\{cr\w*(?:-rt)?\|(\w+)/.exec(value);
  if (code) return TEAMS[code[1]!] ?? null;
  const name = words(value.replace(/\{\{.*?\}\}/g, "")).replace(/\s*\(\w+\)$/, "");
  return name && !/^(TBD|TBA|TBC|Winner|Loser|Runner|\d)/i.test(name) ? name : null;
}

/** "2026–27 …" covers two years, and a date in it may leave the year out. */
function yearOf(month: number, title: string): number {
  const years = /\b(20\d\d)(?:[–-](\d\d))?\b/.exec(title);
  const first = Number(years?.[1]);
  return years?.[2] && month < 7 ? first + 1 : first;
}

/** "26–30 December 2026", "30 December – 3 January", or a Start date template. */
export function dates(value: string, title: string): { start: string; end: string | null } | null {
  const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const template = /\{\{start date[^}]*?\|(\d{4})\|(\d{1,2})\|(\d{1,2})/i.exec(value);
  if (template) return { start: iso(Number(template[1]), Number(template[2]), Number(template[3])), end: null };
  const m = new RegExp(`(\\d{1,2})(?: ${MONTH})?(?: (\\d{4}))?(?: ?[–-] ?(\\d{1,2}) ${MONTH})?(?: (\\d{4}))?`).exec(words(value));
  const last = m?.[5] ?? m?.[2];
  if (!m || !last) return null;
  const month = (name: string) => MONTHS.indexOf(name) + 1;
  const from = month(m[2] ?? last);
  const to = month(last);
  const endYear = Number(m[6] ?? m[3]) || yearOf(to, title);
  if (!endYear) return null;
  return { start: iso(m[4] && from > to ? endYear - 1 : endYear, from, Number(m[1])), end: m[4] ? iso(endYear, to, Number(m[4])) : null };
}

/** The text of every {{name …}} with its position. Templates nest, so the braces are counted. */
function templates(text: string, name: RegExp): { at: number; body: string }[] {
  const found = [];
  for (const m of text.matchAll(name)) {
    let depth = 0;
    let i = m.index;
    do {
      const pair = text.slice(i, i + 2);
      if (pair === "{{" || pair === "}}") {
        depth += pair === "{{" ? 1 : -1;
        i += 2;
      } else i += 1;
    } while (depth > 0 && i < text.length);
    found.push({ at: m.index, body: text.slice(m.index, i - 2) });
  }
  return found;
}

const SCORE = /^(\d+)(?:\/(\d+))?\s*(d(?:ec)?\b)?[^(]*(?:\(([\d.]+))?/;
/** Australian pages write 3/120 for what the rest of the world writes as 120/3. */
function score(value: string, team: string, wicketsFirst: boolean): InningsLine | null {
  const m = SCORE.exec(words(value).replace(/declared|\bdec\b/i, "d"));
  if (!m) return null;
  const [a, b] = [Number(m[1]), m[2] === undefined ? null : Number(m[2])];
  const flip = b !== null && (a <= 10 && b <= 10 ? wicketsFirst : a <= 10);
  return { team, runs: flip ? b! : a, wickets: b === null ? 10 : flip ? a : b, overs: m[4] ?? "", ...(m[3] ? { declared: true } : {}) };
}

/** Stands in for the match number until Wikipedia links to a scorecard. Men and women of one club can play on the same day. */
export const fixtureId = (m: Pick<RecentMatch, "date" | "teams" | "gender">) => `${m.date}-${m.teams.join("-")}-${m.gender}`;

const DONE = /\b(won|win|wins|drawn|draw|tied|tie|no result|abandoned|cancell?ed)\b/i;

export function matchesOn(page: WikiPage, info: PageInfo, today: string): RecentMatch[] {
  const text = strip(page.text);
  const source = `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replaceAll(" ", "_"))}`;
  const wicketsFirst = /\| *score[\w-]* *= *'*\d\/\d\d/.test(text);
  const headings = [...text.matchAll(/^=+\s*(.*?)\s*=+\s*$/gm)].map((m) => ({ at: m.index, name: words(m[1]!) }));
  return templates(text, /\{\{(?:Single|Two)-innings cricket match/gi).flatMap(({ at, body }): RecentMatch[] => {
    const f = new Map([...body.matchAll(/^\s*\|\s*([\w-]+)\s*=[ \t]*(.*)$/gm)].map((m) => [m[1]!.toLowerCase(), m[2]!.trim()]));
    const get = (name: string) => f.get(name) ?? "";
    const when = dates(get("date"), page.title);
    const [a, b] = [teamName(get("team1")), teamName(get("team2"))];
    const heading = headings.findLast((h) => h.at < at)?.name ?? "";
    if (!when || !a || !b || /tour match|warm-up/i.test(heading)) return [];
    const round = words(get("round").replace(/\{\{.*?\}\}/g, ""));
    const scores = [
      [get("score1") || get("score-team1-inns1"), a],
      [get("score2") || get("score-team2-inns1"), b],
      [get("score-team1-inns2"), a],
      [get("score-team2-inns2"), b],
    ].flatMap(([value, team]) => score(value!, team!, wicketsFirst) ?? []);
    const result = words(get("result").replace(/\{\{.*?\}\}/g, "")).replace(/\bwins? (by|the)\b/i, "won $1");
    const last = when.end ?? when.start;
    const finished = DONE.test(result);
    // A match nobody has written up yet is not shown as if it were still going on.
    if (!finished && last < today && (last < dayBefore(today) || !scores.length)) return [];
    // Links look like /match/123 or /series/name-111/match-name-123/…, where the last number is the match.
    const report = /https?:\/\/[^\s\]]+/.exec(get("report"))?.[0] ?? null;
    const id = /\/match\/(\d+)/.exec(report ?? "")?.[1] ?? [...(report ?? "").matchAll(/-(\d{6,})(?=\/|$)/g)].at(-1)?.[1] ?? fixtureId({ date: when.start, teams: [a, b], gender: info.gender });
    const venue = words(get("venue").replace(/\{\{.*?\}\}/g, ""));
    const winner = finished ? ([a, b].find((t) => new RegExp(`^${escape(t)}\\b.*\\bwon\\b`, "i").test(result)) ?? null) : null;
    return [
      {
        id,
        seriesId: null,
        series: info.series,
        kind: info.kind,
        gender: info.gender,
        format: (/\b(Test|ODI|T20I)\b/.exec(heading)?.[1] as Format | undefined) ?? info.format,
        label: round || heading.replace(/^Fixtures /, "") || "Match",
        date: when.start,
        end: when.end,
        venue,
        teams: [a, b],
        scores,
        result: finished ? result : scores.length ? result || "In progress" : "",
        winner,
        status: finished ? "finished" : scores.length ? "playing" : "upcoming",
        scorecard: report,
        source,
        starts: startOf(when.start, words(get("time")), info.series, venue),
      },
    ];
  });
}
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const dayBefore = (date: string, days = 1) => new Date(Date.parse(date) - days * 86_400_000).toISOString().slice(0, 10);

/** Wikipedia has one page for each season of international cricket: 2026–27, then 2027. */
export function seasonTitles(today: string): string[] {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const winter = (y: number) => `International cricket in ${y}–${String(y + 1).slice(2)}`;
  if (month >= 9) return month === 9 ? [winter(year), `International cricket in ${year}`] : [winter(year)];
  return month <= 5 ? (month >= 4 ? [winter(year - 1), `International cricket in ${year}`] : [winter(year - 1)]) : [`International cricket in ${year}`];
}

/** The tours on a season page that have a match between two dates. */
export function toursOn(page: WikiPage, from: string, to: string): PageInfo[] {
  const tours = strip(page.text).split(/^(?====[^=])/m);
  return tours.flatMap((tour): PageInfo[] => {
    const name = words(/^===\s*(.*?)\s*===/.exec(tour)?.[1] ?? "");
    const title = /\{\{main\|\s*([^}|]+)/i.exec(tour)?.[1]?.trim();
    // Youth and second teams are left out, like everywhere else on the site.
    if (!name || !title || /under-19|emerging|rising stars/i.test(title)) return [];
    const cells = [...tour.matchAll(/^\|.*?\|\|\s*([^|]*\d[^|]*?)\s*\|\|/gm)].flatMap((m) => dates(m[1]!, page.title) ?? []);
    if (!cells.some((d) => d.start <= to && (d.end ?? d.start) >= from)) return [];
    const t20 = /T20|Women's Champions Trophy/i.test(title);
    return [{ title, series: name.replace(/ women\b/i, "").replace(/\s*\(round \d+\)/, ""), kind: "international", gender: /women/i.test(title + name) ? "women" : "men", format: t20 ? "T20I" : "ODI" }];
  });
}

const LEAGUES: [title: string, kind: SeriesKind, gender: Gender, format?: Format][] = [
  ["YY Big Bash League season", "league", "men"],
  ["YY Women's Big Bash League season", "league", "women"],
  ["YY Super Smash (men's cricket)", "league", "men"],
  ["YY Super Smash (women's cricket)", "league", "women"],
  ["YY Vijay Hazare Trophy", "domestic", "men", "One-day"],
  ["YY Syed Mushtaq Ali Trophy", "domestic", "men"],
  ["Y International League T20", "league", "men"],
  ["Y SA20", "league", "men"],
  ["Y Indian Premier League", "league", "men"],
  ["Y Women's Premier League (cricket)", "league", "women"],
  ["Y Pakistan Super League", "league", "men"],
  ["Y Bangladesh Premier League", "league", "men"],
  ["Y Caribbean Premier League", "league", "men"],
  ["Y Women's Caribbean Premier League", "league", "women"],
  ["Y Major League Cricket season", "league", "men"],
  ["Y Lanka Premier League", "league", "men"],
  ["Y Nepal Premier League", "league", "men"],
];
/** Pages of leagues that could be on now. A title that does not exist is simply not found. */
export function leaguesOn(today: string): PageInfo[] {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const first = month >= 7 ? year : year - 1;
  const years = month === 12 ? [year, year + 1] : month === 1 ? [year - 1, year] : [year];
  return LEAGUES.flatMap(([pattern, kind, gender, format = "T20"]) => {
    const titles = pattern.startsWith("YY ") ? [pattern.replace("YY", `${first}–${String(first + 1).slice(2)}`)] : years.map((y) => pattern.replace("Y", String(y)));
    return titles.map((title) => ({ title, kind, gender, format, series: title.replace(/^(20\d\d(?:–\d\d)?) (.*?)(?: season)?(?: \(.*\))?$/, "$2 $1") }));
  });
}
