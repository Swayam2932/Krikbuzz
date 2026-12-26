import type { Fixtures, FixtureSeries, TeamFixture, TeamInfo } from "../shared/archive";

const next = (s: FixtureSeries) => s.fixtures[0]?.date ?? s.start;

/** Series with something left to play, soonest first, without the matches that are over. */
export const stillToCome = (schedule: Fixtures, today: string): FixtureSeries[] =>
  schedule.series
    .map((s) => ({ ...s, fixtures: s.fixtures.filter((f) => (f.end ?? f.date) >= today) }))
    // A month-only date is the first of that month, so it stays until the month is over.
    .filter((s) => s.fixtures.length > 0 || (s.end ?? (s.monthOnly ? `${s.start.slice(0, 7)}-31` : s.start)) >= today)
    .sort((a, b) => next(a).localeCompare(next(b)));

const pair = (text: string) => / (?:in|v) /.test(text) ? text.split(/ (?:in|v) /, 2) : [];
const rival = (sides: string[], team: string) => (sides.includes(team) ? (sides.find((s) => s !== team) ?? null) : null);

/**
 * One team's matches to come. A tour is named "Ireland in Pakistan", so all of it belongs to both.
 * In a tournament only matches labelled "India v England" can be given to a team.
 */
export function upcomingFor(team: TeamInfo, schedule: Fixtures, today: string): TeamFixture[] {
  return stillToCome(schedule, today)
    .filter((s) => s.gender === team.gender)
    .flatMap((s): TeamFixture[] => {
      const shared = { series: s.name, source: s.source };
      const whole = (against: string | null): TeamFixture => ({ ...shared, start: s.start, end: s.end, monthOnly: Boolean(s.monthOnly), label: null, against, venue: null });
      const touring = team.kind === "international" ? rival(pair(s.name), team.name) : null;
      if (touring) return s.fixtures.length ? s.fixtures.map((f) => ({ ...shared, start: f.date, end: f.end ?? null, monthOnly: false, label: f.label, against: touring, venue: f.venue })) : [whole(touring)];
      const named = s.fixtures.flatMap((f): TeamFixture[] => {
        const against = rival(pair(f.label), team.name);
        return against ? [{ ...shared, start: f.date, end: f.end ?? null, monthOnly: false, label: null, against, venue: f.venue }] : [];
      });
      if (named.length) return named;
      return team.competition && s.name.startsWith(team.competition) ? [whole(null)] : [];
    })
    .sort((a, b) => a.start.localeCompare(b.start));
}
