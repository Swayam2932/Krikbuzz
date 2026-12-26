/**
 * Rebuilds cricket-data/archive from Cricsheet (https://cricsheet.org, Open Data Commons Attribution License).
 *
 *   npm run archive                 downloads every match, then builds
 *   npm run archive -- <folder>     builds from a folder that already holds all_json.zip and names.csv
 */
import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { gzipSync } from "node:zlib";
import { playerShard, type PlayerRow } from "../../shared/archive";
import { Builder, type SourceMatch } from "./convert";

const FILES = { "all_json.zip": "https://cricsheet.org/downloads/all_json.zip", "names.csv": "https://cricsheet.org/register/names.csv" };
/** Every match since this day has a scorecard page. */
const SINCE = "2025-01-01";
/** These keep all their seasons. */
const ALWAYS = /^(Indian Premier League|Women's Premier League|ICC .*(World Cup|World Twenty20|Champions Trophy|World Test Championship).*|(Men's |Women's )?(World T20|T20 World Cup))$/i;
const NOT_ALWAYS = /qualif|region|under|challenge|league [0-9]|super league|sub/i;

const OUT = path.resolve("cricket-data/archive");
const folder = process.argv[2] ? path.resolve(process.argv[2]) : mkdtempSync(path.join(tmpdir(), "cricsheet-"));

for (const [name, url] of Object.entries(FILES)) {
  const file = path.join(folder, name);
  if (existsSync(file)) continue;
  console.log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url} answered ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(file));
}

const matches = path.join(folder, "matches");
if (!existsSync(matches)) {
  mkdirSync(matches);
  execFileSync("unzip", ["-q", path.join(folder, "all_json.zip"), "*.json", "-d", matches]);
}

const names = new Map<string, string[]>();
for (const line of readFileSync(path.join(folder, "names.csv"), "utf8").split(/\r?\n/).slice(1)) {
  const comma = line.indexOf(",");
  if (comma < 1) continue;
  const id = line.slice(0, comma);
  names.set(id, [...(names.get(id) ?? []), line.slice(comma + 1).replace(/^"|"$/g, "")]);
}

const builder = new Builder();
let skipped = 0;
for (const file of readdirSync(matches)) {
  if (!file.endsWith(".json")) continue;
  const source = JSON.parse(readFileSync(path.join(matches, file), "utf8")) as SourceMatch;
  if (!source.info?.teams || !source.info.dates?.length) {
    skipped += 1;
    continue;
  }
  const event = source.info.event?.name ?? "";
  builder.add(path.basename(file, ".json"), source, source.info.dates[0]! >= SINCE || (ALWAYS.test(event) && !NOT_ALWAYS.test(event)));
}
const { index, details, teamDetails, players } = builder.finish(names);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.join(OUT, "series"), { recursive: true });
mkdirSync(path.join(OUT, "players"));
mkdirSync(path.join(OUT, "teams"));
let bytes = 0;
const save = (name: string, value: unknown) => {
  const data = gzipSync(JSON.stringify(value), { level: 9 });
  bytes += data.length;
  writeFileSync(path.join(OUT, `${name}.json.gz`), data);
};
save("index", index);
const total = (p: (typeof players)[number], key: "matches" | "runs" | "wickets") =>
  p.career.filter((c) => c.format !== "IPL" && c.format !== "WPL").reduce((sum, c) => sum + c[key], 0);
save(
  "players",
  players.map((p): PlayerRow => ({
    id: p.id,
    name: p.fullName,
    short: p.name,
    team: p.teams[0]!,
    gender: p.gender,
    lastPlayed: p.lastPlayed,
    matches: total(p, "matches"),
    runs: total(p, "runs"),
    wickets: total(p, "wickets"),
  })),
);
for (const [shard, list] of Map.groupBy(players, (p) => playerShard(p.id))) save(`players/${shard}`, list);
for (const [id, detail] of teamDetails) save(`teams/${id}`, detail);
for (const [id, detail] of details) save(`series/${id}`, detail);
console.log(`Up to ${index.upTo}: ${index.careerMatches} matches read, ${index.matches.length} with scorecards, ${index.series.length} series, ${index.teams.length} teams, ${players.length} players. ${skipped} skipped. ${(bytes / 1e6).toFixed(1)} MB.`);
