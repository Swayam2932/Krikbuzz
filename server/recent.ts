import type { RecentMatch } from "../shared/archive";
import { dayBefore, leaguesOn, matchesOn, seasonTitles, toursOn, type PageInfo, type WikiPage } from "./wiki";

const API = "https://en.wikipedia.org/w/api.php";
const EVERY_MS = 30 * 60_000;
const RETRY_MS = 5 * 60_000;
/** Pages per request. Together they stay well under Wikipedia's size limit for one answer. */
const BATCH = 10;

/** The date in India, where most fans of this site are. */
export const todayInIndia = (now = Date.now()) => new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wikipedia asks scripts to go one request at a time, to name themselves and to wait when told. */
async function fetchPages(titles: string[]): Promise<WikiPage[]> {
  const pages: WikiPage[] = [];
  for (let i = 0; i < titles.length; i += BATCH) {
    const query = new URLSearchParams({ action: "query", prop: "revisions", rvprop: "content", rvslots: "main", format: "json", formatversion: "2", redirects: "1", titles: titles.slice(i, i + BATCH).join("|") });
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${API}?${query}`, { headers: { "user-agent": "cricket-results-reader/1.0" }, signal: AbortSignal.timeout(20_000) });
      if (res.ok) {
        const body = (await res.json()) as { query?: { pages?: { title: string; revisions?: { slots: { main: { content: string } } }[] }[] } };
        for (const p of body.query?.pages ?? []) if (p.revisions?.[0]) pages.push({ title: p.title, text: p.revisions[0].slots.main.content });
        break;
      }
      await res.body?.cancel();
      if (attempt === 4 || (res.status !== 429 && res.status < 500)) throw new Error(`Wikipedia answered ${res.status}`);
      await sleep(Math.min(Number(res.headers.get("retry-after")) || 10, 60) * 1000 + 1000);
    }
    await sleep(1000);
  }
  return pages;
}

/** Every match between two dates, from the season page, the tour pages it links to and the leagues. */
export async function readMatches(from: string, to: string, today: string, get = fetchPages): Promise<RecentMatch[]> {
  const seasons = await get([...new Set([...seasonTitles(from), ...seasonTitles(today)])]);
  const infos = new Map<string, PageInfo>([...seasons.flatMap((p) => toursOn(p, from, to)), ...leaguesOn(today)].map((i) => [i.title, i]));
  const pages = await get([...infos.keys()]);
  const matches = new Map<string, RecentMatch>();
  for (const page of pages) {
    const info = infos.get(page.title);
    if (!info) continue;
    for (const m of matchesOn(page, info, today)) if (m.date <= to && (m.end ?? m.date) >= from) matches.set(m.id, m);
  }
  return [...matches.values()];
}

/** Keeps the latest results in memory. The live site needs no one to refresh them. */
export class Recent {
  matches: RecentMatch[];
  checkedAt: string | null = null;
  /** Goes up when the matches change, so lists built from them know to rebuild. */
  version = 0;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  /** `saved` is the copy shipped with the code, shown until the first read succeeds. */
  constructor(
    saved: RecentMatch[],
    private archiveUpTo: string,
    private get = fetchPages,
  ) {
    this.matches = saved;
  }

  async refresh() {
    const today = todayInIndia();
    // Reaches back to where the archive ends, so Results has no gap, but never more than two months.
    const from = [dayBefore(today, 60), [dayBefore(today, 8), this.archiveUpTo].sort()[0]!].sort()[1]!;
    const matches = await readMatches(from, dayBefore(today, -8), today, this.get);
    // An empty answer means a page moved or was damaged. What we have is better than nothing.
    if (!matches.length) throw new Error("no matches found");
    this.matches = matches;
    this.checkedAt = new Date().toISOString();
    this.version += 1;
  }

  start() {
    const run = async () => {
      let wait = EVERY_MS;
      await this.refresh().catch((err: Error) => {
        console.warn(`[recent] could not read this week's results: ${err.message}`);
        wait = RETRY_MS;
      });
      if (!this.stopped) this.timer = setTimeout(run, wait).unref();
    };
    void run();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }
}
