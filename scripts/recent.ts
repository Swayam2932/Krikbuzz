/** Saves this week's matches as the copy the site starts with: npm run recent */
import { writeFileSync } from "node:fs";
import { dayBefore } from "../server/wiki";
import { readMatches, todayInIndia } from "../server/recent";

const today = todayInIndia();
const matches = await readMatches(dayBefore(today, 8), dayBefore(today, -8), today);
if (!matches.length) throw new Error("No matches found, so the saved copy was left as it was.");
matches.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
writeFileSync(new URL("../cricket-data/recent.json", import.meta.url), `${JSON.stringify(matches, null, 1)}\n`);
console.log(`${matches.length} matches saved.`);
