import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { Replay } from "../shared/replay";
import { TEAMS } from "../shared/teams";
import { DATA } from "./archive";

export const REPLAYS: Replay[] = JSON.parse(gunzipSync(readFileSync(path.join(DATA, "replays.json.gz"))).toString());

export const replayOf = (matchId: string): Replay | null => REPLAYS.find((r) => r.id === matchId) ?? null;

/** The two sides of a match. A country's players depend on the match, so replays bring their own. */
export function sidesOf(match: { id: string; home: string; away: string }): { code: string; players: { name: string }[] }[] {
  return replayOf(match.id)?.teams ?? [TEAMS[match.home]!, TEAMS[match.away]!];
}
