/** Shared checks on anything a model writes. Text that fails is thrown away, never repaired. */

const NUMBER_WORDS =
  /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|half-century|century|ton|double|triple|treble|first|second|third|fourth|fifth|sixth|hat-trick|hattrick|maiden|dozen|twice|thrice|brace)s?\b/gi;

export const numbersIn = (text: string): string[] => text.match(/\d+(?:\.\d+)?/g) ?? [];

/** True when every number in the text, as digits or as a word, also appears in the facts. */
export function numbersAreFrom(text: string, facts: string, allowedWords: string[] = []): boolean {
  const known = new Set(numbersIn(facts));
  if (!numbersIn(text).every((n) => known.has(n))) return false;
  const allowed = new Set(allowedWords.map((w) => w.toLowerCase()));
  // A word the facts use themselves is fine in the same form, such as "fours" in "fours 3".
  for (const w of facts.match(NUMBER_WORDS) ?? []) allowed.add(w.toLowerCase());
  return (text.match(NUMBER_WORDS) ?? []).every((w) => {
    const word = w.toLowerCase();
    return allowed.has(word) || allowedWords.includes(word.replace(/e?s$/, ""));
  });
}

export function cleanLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text.length >= 8 && text.length <= max && !/https?:|[<>{}]/i.test(text) ? text : null;
}
