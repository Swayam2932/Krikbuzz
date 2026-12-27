/** One set of search rules for the site search and for the search box of every page. */

/** Short and other names fans type. Initials such as "rcb" are worked out from the name, so only the rest is listed. */
const OTHER_NAMES: Record<string, string> = {
  Afghanistan: "afg",
  Australia: "aus",
  Bangladesh: "ban",
  England: "eng",
  India: "ind",
  Ireland: "ire",
  Netherlands: "ned holland",
  "New Zealand": "nz newzealand",
  Pakistan: "pak",
  Scotland: "sco",
  "South Africa": "sa southafrica",
  "Sri Lanka": "sl srilanka",
  "West Indies": "wi westindies windies",
  Zimbabwe: "zim",
  "Punjab Kings": "pbks kxip",
  "Sunrisers Hyderabad": "srh",
  "UP Warriorz": "upw",
  Bengaluru: "bangalore",
  Bangalore: "bengaluru",
};
const OTHER = Object.entries(OTHER_NAMES).map(([name, codes]) => ({ name: new RegExp(`\\b${name}\\b`), codes: codes.split(" ") }));

const CODES = new Set(OTHER.flatMap((other) => other.codes));

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const split = (text: string) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const APOSTROPHE = /['’‘]/g;

/** The first letters of a name: "Indian Premier League 2026" gives "ipl". "ICC" in front is left out. */
export const initials = (name: string) => split(name.replace(/^ICC /, "").replace(APOSTROPHE, "")).filter((w) => /^\p{L}/u.test(w)).map((w) => w[0]).join("");

/** The words a text can be found by. "O'Brien" is found as "obrien" and as "brien". */
export function searchWords(...texts: string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const w of [...split(text), ...split(text.replace(APOSTROPHE, ""))]) found.add(w);
    for (const other of OTHER) if (other.name.test(text)) for (const code of other.codes) found.add(code);
  }
  return [...found];
}

/** A team is also found by its initials, and with its name written as one word. */
export const teamWords = (name: string) => [initials(name), split(name).join("")];

const GENDER: Record<string, string> = { womens: "women", woman: "women", ladies: "women", mens: "men" };

/** The words of a query. "v" and "vs" after a team say nothing, but the "v" of "v kohli" does. */
export function queryWords(q: string): string[] {
  const list = split(q.replace(APOSTROPHE, "")).map((w) => GENDER[w] ?? w);
  const kept = list.filter((w, i) => w !== "vs" && w !== "versus" && !(w === "v" && i > 0));
  return kept.length ? kept : list;
}

/** How many letters differ, where two swapped letters count once. Stops at `max` + 1. */
function difference(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let n = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before[j - 2]! + 1);
      row.push(n);
    }
    if (Math.min(...row) > max) return max + 1;
    [before, last] = [last, row];
  }
  return last[b.length]!;
}

const NONE = 9;
/** 0 for the same word, 1 for its start, more for a close spelling, which only counts when `loose`. */
function distance(want: string, word: string, loose: boolean): number {
  if (word === want) return 0;
  if (word.startsWith(want)) return 1;
  if (!loose || want.length < 4 || word.length < 4 || word[0] !== want[0]) return NONE;
  const max = want.length < 7 ? 1 : 2;
  const n = difference(want, word, max);
  return n > max ? NONE : 1 + n;
}

interface Options {
  /** Also accept close spellings. */
  loose?: boolean;
  /** Put the best fit first. Otherwise the order of the list stays. */
  best?: boolean;
}

/** The items that fit every word of the query. */
export function search<T>(items: readonly T[], q: string, wordsOf: (item: T) => readonly string[], { loose = false, best = false }: Options = {}): T[] {
  const want = queryWords(q);
  if (!want.length) return [...items];
  // Lists repeat the same words thousands of times, so each word is compared once.
  const known = want.map(() => new Map<string, number>());
  const hits: { item: T; each: number[]; total: number }[] = [];
  for (const item of items) {
    const words = wordsOf(item);
    const each: number[] = [];
    for (const [i, w] of want.entries()) {
      let least = NONE;
      for (const word of words) {
        let n = known[i]!.get(word);
        if (n === undefined) known[i]!.set(word, (n = distance(w, word, loose)));
        if (n < least) least = n;
      }
      if (least === NONE) break;
      each.push(least);
    }
    if (each.length === want.length) hits.push({ item, each, total: each.reduce((a, b) => a + b, 0) });
  }
  if (best) return hits.sort((a, b) => a.total - b.total).map((h) => h.item);
  // In a list by date, "ind" means India and not every ground that starts with those letters, such as Indore.
  const exact = want.map((w, i) => (w.length === 2 || CODES.has(w)) && hits.some((h) => h.each[i] === 0));
  return hits.filter((h) => exact.every((only, i) => !only || h.each[i] === 0)).map((h) => h.item);
}

/** Like `search`, but close spellings are tried when nothing fits. */
export function searchOrNear<T>(items: readonly T[], q: string, wordsOf: (item: T) => readonly string[], options: Options = {}): T[] {
  const found = search(items, q, wordsOf, options);
  return found.length ? found : search(items, q, wordsOf, { ...options, loose: true });
}
