/**
 * Builds cricket-data/replays.json.gz: the real matches that the match centre plays again, ball by ball.
 * They come from Cricsheet (https://cricsheet.org, Open Data Commons Attribution License).
 *
 *   npm run replays                 downloads the matches, then builds
 *   npm run replays -- <folder>     builds from a folder that already holds the .json files
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { PlayerRow } from "../shared/archive";
import type { Replay, ReplayBall } from "../shared/replay";
import type { WicketKind } from "../shared/types";
import { scorecard, type SourceMatch } from "./archive/convert";

const PICKS = [
  { id: "ind-rsa-2024", source: "1415755", zip: "t20s_male_json.zip", title: "T20 World Cup 2024 final" },
  { id: "ind-pak-2021", source: "1273727", zip: "t20s_male_json.zip", title: "T20 World Cup 2021" },
  { id: "ind-aus-2025", source: "1466426", zip: "odis_male_json.zip", title: "Champions Trophy 2025 semi-final" },
];
const CODES: Record<string, string> = { India: "IND", Pakistan: "PAK", "South Africa": "RSA", Australia: "AUS" };
/** Where the archive has only initials, or a longer name than the one people know. */
const KNOWN_AS: Record<string, string> = {
  "SA Yadav": "Suryakumar Yadav",
  "CV Varun": "Varun Chakravarthy",
  "C Connolly": "Cooper Connolly",
  "Kuldeep Yadav": "Kuldeep Yadav",
  "Shaheen Shah Afridi": "Shaheen Shah Afridi",
};
const KINDS: Record<string, WicketKind> = { caught: "caught", "caught and bowled": "caught", bowled: "bowled", lbw: "lbw", stumped: "stumped", "run out": "run out" };

const folder = process.argv[2] ? path.resolve(process.argv[2]) : mkdtempSync(path.join(tmpdir(), "replays-"));
const people = new Map(
  (JSON.parse(gunzipSync(readFileSync("cricket-data/archive/players.json.gz")).toString()) as PlayerRow[]).map((p) => [p.id, p.name]),
);

async function read(source: string, zip: string): Promise<SourceMatch> {
  const file = path.join(folder, `${source}.json`);
  if (!existsSync(file)) {
    const archive = path.join(folder, zip);
    if (!existsSync(archive)) {
      const res = await fetch(`https://cricsheet.org/downloads/${zip}`);
      if (!res.ok) throw new Error(`${zip} answered ${res.status}`);
      writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
    }
    execFileSync("unzip", ["-q", archive, `${source}.json`, "-d", folder]);
  }
  return JSON.parse(readFileSync(file, "utf8")) as SourceMatch;
}

/** Stops on anything the match centre cannot show correctly, so no replay is quietly wrong. */
function build({ id, source, title }: (typeof PICKS)[number], m: SourceMatch): Replay {
  const refuse = (why: string): never => {
    throw new Error(`${id}: ${why}`);
  };
  const { info } = m;
  const card = scorecard(source, m);
  const known = (name: string) => KNOWN_AS[name] ?? people.get(info.registry?.people?.[name] ?? "") ?? name;
  if (m.innings?.length !== 2 || info.outcome.method || (info.balls_per_over ?? 6) !== 6) refuse("needs two full innings of six-ball overs");
  const sides = m.innings!.map((i) => i.team);
  const balls: ReplayBall[] = [];
  for (const [n, inn] of m.innings!.entries()) {
    const deliveries = (inn.overs ?? []).flatMap((o) => o.deliveries.map((d) => ({ ...d, over: o.over + 1 })));
    const seen = new Set<string>();
    for (const [i, d] of deliveries.entries()) {
      seen.add(d.batter).add(d.non_striker);
      const extras = Object.entries(d.extras ?? {});
      if (extras.length > 1 || d.extras?.penalty) refuse("a ball has two kinds of extras");
      if ((d.wickets?.length ?? 0) > 1) refuse("a ball has two wickets");
      const w = d.wickets?.[0];
      if (w && !KINDS[w.kind]) refuse(`no support for "${w.kind}"`);
      const after = deliveries[i + 1];
      const next = w && after ? ([after.batter, after.non_striker].find((p) => !seen.has(p)) ?? null) : null;
      const fielder = w?.kind === "caught and bowled" ? d.bowler : w?.fielders?.[0]?.name;
      if (w && !fielder && !["bowled", "lbw"].includes(w.kind)) refuse(`nobody is named for a ${w.kind}`);
      const { wides, noballs, byes } = d.extras ?? {};
      balls.push({
        innings: (n + 1) as 1 | 2,
        over: d.over,
        bowler: known(d.bowler),
        striker: known(d.batter),
        nonStriker: known(d.non_striker),
        batRuns: d.runs.batter,
        extras: d.runs.extras,
        extraType: !extras.length ? null : wides ? "wide" : noballs ? "noball" : byes ? "bye" : "legbye",
        boundary: !d.runs.non_boundary && (d.runs.batter === 4 || d.runs.batter === 6) ? d.runs.batter : null,
        wicket: w ? { kind: KINDS[w.kind]!, player: known(w.player_out), fielder: fielder ? known(fielder) : null, next: next && known(next) } : null,
      });
    }
  }
  const team = (name: string) => ({ code: CODES[name] ?? refuse(`no code for ${name}`), players: info.players[name]!.map((p) => ({ name: known(p) })) });
  return {
    id,
    info: { title, date: card.date, venue: card.venue, resultId: source },
    overs: info.overs ?? refuse("no number of overs"),
    teams: [team(sides[0]!), team(sides[1]!)],
    result: card.result,
    balls,
  };
}

const replays: Replay[] = [];
for (const pick of PICKS) replays.push(build(pick, await read(pick.source, pick.zip)));
writeFileSync("cricket-data/replays.json.gz", gzipSync(JSON.stringify(replays), { level: 9 }));
for (const r of replays) console.log(`${r.id}: ${r.balls.length} balls, ${r.result}, ${r.info.date}`);
