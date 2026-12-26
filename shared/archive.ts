/** Real matches, players and teams. They are built from Cricsheet by scripts/archive and never mixed with the simulated match. */
export type Gender = "men" | "women";
export type SeriesKind = "international" | "league" | "domestic";
export const FORMATS = ["Test", "ODI", "T20I", "T20", "One-day", "Multi-day"] as const;
export type Format = (typeof FORMATS)[number];

/** The ICC's full members. */
export const FULL_MEMBERS = ["India", "Australia", "England", "South Africa", "New Zealand", "Pakistan", "Sri Lanka", "West Indies", "Bangladesh", "Afghanistan", "Ireland", "Zimbabwe"];

export interface InningsLine {
  team: string;
  runs: number;
  wickets: number;
  overs: string;
  declared?: boolean;
}

export interface ArchiveMatch {
  id: string;
  seriesId: string;
  series: string;
  gender: Gender;
  format: Format;
  /** "3rd ODI", "Match 12", "Final". */
  label: string;
  date: string;
  venue: string;
  teams: [string, string];
  scores: InningsLine[];
  result: string;
  winner: string | null;
}

export interface BattingLine {
  id: string | null;
  name: string;
  out: string | null;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}
export interface BowlingLine {
  id: string | null;
  name: string;
  balls: number;
  maidens: number;
  runs: number;
  wickets: number;
}
export interface ArchiveInnings extends InningsLine {
  batting: BattingLine[];
  bowling: BowlingLine[];
  extras: number;
  didNotBat: { id: string | null; name: string }[];
}
export interface ArchiveScorecard extends ArchiveMatch {
  toss: string | null;
  playerOfMatch: string[];
  innings: ArchiveInnings[];
}

export interface TableRow {
  team: string;
  played: number;
  won: number;
  lost: number;
  /** Ties and no-results. */
  other: number;
  points: number;
  netRunRate: number;
}
export interface PointsTable {
  name: string | null;
  rows: TableRow[];
}
export interface Leader {
  id: string | null;
  name: string;
  team: string;
  matches: number;
  value: number;
}

export interface SeriesInfo {
  id: string;
  name: string;
  season: string;
  gender: Gender;
  kind: SeriesKind;
  formats: Format[];
  start: string;
  end: string;
  matches: number;
  teams: string[];
}
export interface SeriesDetail {
  tables: PointsTable[];
  /** Wins per side in a two-team series, for example "ODI: India 2, Australia 1". */
  tally: string[];
  runs: Leader[];
  wickets: Leader[];
  scorecards: ArchiveScorecard[];
}

export interface TeamInfo {
  id: string;
  name: string;
  gender: Gender;
  kind: SeriesKind;
  /** For a league or domestic team, the competition it played last. */
  competition: string | null;
  matches: number;
  won: number;
  lost: number;
  lastPlayed: string;
  /** Latest first: W, L, or D for a draw, tie or no result. */
  form: ("W" | "L" | "D")[];
  squad: { id: string; name: string; matches: number }[];
}

export interface CareerLine {
  /** A format, or a single big league such as "IPL". Leagues are also counted in "T20". */
  format: string;
  matches: number;
  innings: number;
  notOuts: number;
  runs: number;
  high: number;
  highNotOut: boolean;
  faced: number;
  hundreds: number;
  fifties: number;
  fours: number;
  sixes: number;
  catches: number;
  balls: number;
  conceded: number;
  wickets: number;
  best: [wickets: number, runs: number] | null;
  fiveFors: number;
}
export interface PlayerMatch {
  matchId: string;
  date: string;
  format: Format;
  against: string;
  bat: string | null;
  bowl: string | null;
}
export interface PlayerProfile {
  id: string;
  /** As printed on scorecards, for example "V Kohli". */
  name: string;
  fullName: string;
  gender: Gender;
  teams: string[];
  lastPlayed: string;
  career: CareerLine[];
  recent: PlayerMatch[];
}
/** One line of the player list. The full profile is stored apart, so searching needs little memory. */
export interface PlayerRow {
  id: string;
  name: string;
  /** The scorecard spelling, so that "V Kohli" is found too. */
  short: string;
  team: string;
  gender: Gender;
  lastPlayed: string;
  matches: number;
  runs: number;
  wickets: number;
}

export interface FormTable {
  gender: Gender;
  format: Format;
  since: string;
  runs: Leader[];
  wickets: Leader[];
}
export interface ArchiveIndex {
  /** Date of the newest match in the data. */
  upTo: string;
  /** Matches the career figures were worked out from. */
  careerMatches: number;
  series: SeriesInfo[];
  matches: ArchiveMatch[];
  teams: TeamInfo[];
  form: FormTable[];
}

export interface RankingRow {
  /** Tied rows share a rank. */
  rank: number;
  name: string;
  team: string | null;
  rating: number;
}
export interface RankingTable {
  gender: Gender;
  format: "Test" | "ODI" | "T20I";
  type: "teams" | "batting" | "bowling" | "allrounders";
  /** The date of the ICC list this was copied from. */
  asOf: string;
  rows: RankingRow[];
}
export interface Rankings {
  source: { name: string; url: string };
  tables: RankingTable[];
}

export interface Fixture {
  date: string;
  end?: string;
  label: string;
  venue: string | null;
}
export interface FixtureSeries {
  name: string;
  gender: Gender;
  kind: SeriesKind;
  start: string;
  end: string | null;
  /** Only the month is known. */
  monthOnly?: boolean;
  note?: string;
  source: string;
  fixtures: Fixture[];
}
export interface Fixtures {
  checkedOn: string;
  series: FixtureSeries[];
}

/** Profiles are stored in files of a few dozen players each. */
export const playerShard = (id: string) => id.slice(0, 2);

export const slug = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
export const teamId = (name: string, gender: Gender) => `${slug(name)}-${gender}`;
