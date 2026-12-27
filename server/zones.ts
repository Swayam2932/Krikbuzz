/** Local start times on Wikipedia have no time zone, so it is worked out from where the match is played. */
const CITIES: [RegExp, string][] = [
  [/\bPerth\b/, "Australia/Perth"],
  [/\bAdelaide\b/, "Australia/Adelaide"],
  [/\b(Brisbane|Gold Coast|Carrara|Mackay|Cairns|Townsville)\b/, "Australia/Brisbane"],
  [/\bDarwin\b/, "Australia/Darwin"],
  [/\b(Dubai|Sharjah|Abu Dhabi)\b/, "Asia/Dubai"],
  [/\b(Kingston|Jamaica)\b/, "America/Jamaica"],
  [/\b(Lauderhill|New York|Morrisville)\b/, "America/New_York"],
  [/\b(Dallas|Grand Prairie)\b/, "America/Chicago"],
  [/\b(Oakland|Los Angeles|Pomona)\b/, "America/Los_Angeles"],
];
const HOSTS: Record<string, string> = {
  Australia: "Australia/Sydney", Bangladesh: "Asia/Dhaka", England: "Europe/London", India: "Asia/Kolkata", Ireland: "Europe/Dublin", Kenya: "Africa/Nairobi",
  Namibia: "Africa/Windhoek", Nepal: "Asia/Kathmandu", Netherlands: "Europe/Amsterdam", "New Zealand": "Pacific/Auckland", Oman: "Asia/Muscat", Pakistan: "Asia/Karachi",
  Scotland: "Europe/London", "South Africa": "Africa/Johannesburg", "Sri Lanka": "Asia/Colombo", Uganda: "Africa/Kampala", "West Indies": "America/Port_of_Spain", Zimbabwe: "Africa/Harare",
};
const LEAGUES: [RegExp, string][] = [
  [/Big Bash/, HOSTS.Australia!],
  [/Super Smash/, HOSTS["New Zealand"]!],
  [/Vijay Hazare|Syed Mushtaq Ali|Indian Premier|^Women's Premier League/, HOSTS.India!],
  [/International League T20/, "Asia/Dubai"],
  [/SA20/, HOSTS["South Africa"]!],
  [/Pakistan Super/, HOSTS.Pakistan!],
  [/Bangladesh Premier/, HOSTS.Bangladesh!],
  [/Caribbean Premier/, HOSTS["West Indies"]!],
  [/Lanka Premier/, HOSTS["Sri Lanka"]!],
  [/Nepal Premier/, HOSTS.Nepal!],
];

export function zoneOf(series: string, venue: string): string | null {
  const named = (list: [RegExp, string][], text: string) => list.find(([name]) => name.test(text))?.[1];
  return named(CITIES, venue) ?? named(LEAGUES, series) ?? HOSTS[/ in (.+)$/.exec(series)?.[1] ?? ""] ?? null;
}

/** The moment a clock in this zone shows this date and time. */
function moment(date: string, time: string, zone: string): number {
  const wanted = Date.parse(`${date}T${time}Z`);
  const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "medium" });
  const shift = (at: number) => Date.parse(`${clock.format(at).replace(" ", "T")}Z`) - at;
  // The second look is for a clock change between the first guess and the answer.
  return wanted - shift(wanted - shift(wanted));
}

/**
 * When a match starts. If the time or the place is not known, it is the earliest moment the match could start:
 * midnight at the ground, or midnight in the first time zone on Earth to reach that date.
 */
export function startOf(date: string, time: string, series: string, venue: string): { at: string; exact: boolean } {
  const zone = zoneOf(series, venue);
  const clock = /^\s*(\d{1,2})[:.](\d\d)\s*(am|pm)?/i.exec(time);
  const hour = clock ? (clock[3] ? (Number(clock[1]) % 12) + (/pm/i.test(clock[3]) ? 12 : 0) : Number(clock[1])) : 24;
  const exact = Boolean(zone && clock && hour < 24 && Number(clock[2]) < 60);
  const at = !zone ? Date.parse(`${date}T00:00Z`) - 14 * 3_600_000 : moment(date, exact ? `${String(hour).padStart(2, "0")}:${clock![2]}` : "00:00", zone);
  return { at: new Date(at).toISOString(), exact };
}
