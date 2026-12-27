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
  /** Matches and wins in the last 12 months. */
  matches: number;
  won: number;
  lost: number;
  lastPlayed: string;
  /** Latest first. */
  form: Outcome[];
}

/** Won, lost, or D for a draw, tie or no result. */
export type Outcome = "W" | "L" | "D";
export interface Tally {
  played: number;
  won: number;
  lost: number;
}
export interface TeamPhase {
  name: "Powerplay" | "Middle overs" | "Death overs";
  overs: string;
  /** Runs per over scored and conceded, and what the same teams average in this phase. */
  scored: number;
  conceded: number;
  average: number;
}
/** One team in one format over the last 12 months. */
export interface TeamRecord extends Tally {
  format: Format;
  /** The 12 months before. */
  before: Tally;
  battingFirst: Tally;
  chasing: Tally;
  /** Only for tours, where one side is clearly the host. */
  home: Tally;
  away: Tally;
  /** Average total when batting first in a full match. Not for multi-day cricket. */
  firstTotal: { team: number; average: number; innings: number } | null;
  /** Runs scored per wicket lost, and conceded per wicket taken. */
  perWicket: { scored: number; conceded: number; average: number } | null;
  highest: TeamTotal | null;
  lowest: TeamTotal | null;
  phases: TeamPhase[];
  /** Who the averages are taken from: "full members" or a competition. */
  peers: string;
}
export interface TeamTotal {
  runs: number;
  wickets: number;
  against: string;
  matchId: string;
}
export interface TeamInsight {
  good: boolean;
  format: Format;
  text: string;
}
export interface HeadToHead extends Tally {
  opponent: string;
  /** Latest first, at most five. */
  form: Outcome[];
  last: string;
}
export interface TeamPlayer {
  id: string;
  name: string;
  role: "Batter" | "All-rounder" | "Wicket-keeper" | "Bowler";
  matches: number;
  formats: {
    format: Format;
    matches: number;
    innings: number;
    notOuts: number;
    runs: number;
    faced: number;
    wickets: number;
    balls: number;
    conceded: number;
  }[];
}
export interface TeamDetail {
  since: string;
  records: TeamRecord[];
  insights: TeamInsight[];
  /** From every match in the data, not just the last 12 months. */
  headToHead: { format: Format; since: string; rows: HeadToHead[] }[];
  recent: { matchId: string; date: string; format: Format; against: string; outcome: Outcome; result: string; scorecard?: string | null }[];
  players: TeamPlayer[];
}
/** A team's place in the ICC list. */
export interface TeamRank {
  format: "Test" | "ODI" | "T20I";
  rank: number;
  rating: number;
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

/** A match still to come, or a whole series when its matches are not announced. */
export interface TeamFixture {
  start: string;
  end: string | null;
  monthOnly: boolean;
  /** Such as "3rd ODI", or null for a whole series. */
  label: string | null;
  against: string | null;
  series: string;
  venue: string | null;
  source: string;
}
export type TeamListItem = TeamInfo & { ranks: TeamRank[] };
/** What GET /api/teams/:id returns. */
export interface TeamPageData extends TeamDetail {
  team: TeamListItem;
  /** The same country's or club's other side, if there is one. */
  other: { id: string; gender: Gender } | null;
  upcoming: TeamFixture[];
  rankedPlayers: { id: string | null; name: string; list: "batting" | "bowling" | "allrounders"; format: TeamRank["format"]; rank: number }[];
  /** False for Afghanistan, whose matches are not published. */
  hasMatches: boolean;
}

/**
 * A match from this week, read from Wikipedia by the server while it runs.
 * It has scores and a result, but no scorecard until the archive is rebuilt with it.
 */
export interface RecentMatch extends Omit<ArchiveMatch, "seriesId"> {
  /** Null when the series is not in the archive. */
  seriesId: string | null;
  kind: SeriesKind;
  end: string | null;
  status: "finished" | "playing" | "upcoming";
  /** Full scorecard on another site. Null when we have our own. */
  scorecard: string | null;
  source: string;
  /** When it starts, or if that is not `exact`, the earliest it could. Missing on matches from the archive. */
  starts?: { at: string; exact: boolean };
}
/** Fans' votes on who will win a real match. Votes are in the order of the match's teams. */
export interface WinnerPoll {
  open: boolean;
  votes: [number, number];
  mine: string | null;
}
/** What GET /api/recent returns. */
export interface RecentPage {
  today: string;
  /** Today and the seven days before, latest first. */
  recent: RecentMatch[];
  /** The next seven days, soonest first. */
  upcoming: RecentMatch[];
  /** When the server last read the results, or null if it has only the saved copy. */
  checkedAt: string | null;
}

/** What the site search found, a few of each kind. */
export interface SiteSearch {
  /** True when nothing fits as typed, and these are close spellings. */
  similar: boolean;
  teams: TeamInfo[];
  players: PlayerRow[];
  series: SeriesInfo[];
  /** Matches in progress and of the next days. */
  upcoming: RecentMatch[];
  matches: (ArchiveMatch | RecentMatch)[];
}
