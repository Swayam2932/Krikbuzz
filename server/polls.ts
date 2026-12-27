import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { RecentMatch, WinnerPoll } from "../shared/archive";
import type { Db } from "./db";
import { HttpError, parse } from "./errors";
import type { Recent } from "./recent";
import { fixtureId } from "./wiki";

const Vote = z.object({ team: z.string().min(1).max(100) });

const isOpen = (m: RecentMatch) => m.status === "upcoming" && m.starts !== undefined && Date.now() < Date.parse(m.starts.at);

/** Moves votes made under a match's date and teams to its number, so a new date later cannot separate them. */
const adopt = (db: Db, match: RecentMatch) =>
  db.query(
    `UPDATE winner_votes v SET match_id = $1 WHERE match_id = $2
     AND NOT EXISTS (SELECT 1 FROM winner_votes o WHERE o.match_id = $1 AND o.user_id = v.user_id)`,
    [match.id, fixtureId(match)],
  );

async function pollsFor(db: Db, matches: RecentMatch[], userId: string | null): Promise<Record<string, WinnerPoll>> {
  // Votes made before Wikipedia linked to a scorecard are under the match's date and teams.
  const owner = new Map(matches.flatMap((m) => [[fixtureId(m), m], [m.id, m]] as const));
  const polls: Record<string, WinnerPoll> = Object.fromEntries(matches.map((m) => [m.id, { open: isOpen(m), votes: [0, 0], mine: null }]));
  const rows = await db.query<{ matchId: string; team: string; votes: number; mine: boolean | null }>(
    `SELECT match_id AS "matchId", team, count(*)::int AS votes, bool_or(user_id = $2::uuid) AS mine
     FROM winner_votes WHERE match_id = ANY($1::text[]) GROUP BY match_id, team`,
    [[...owner.keys()], userId],
  );
  for (const row of rows) {
    const match = owner.get(row.matchId)!;
    const side = match.teams.indexOf(row.team);
    if (side < 0) continue;
    const poll = polls[match.id]!;
    poll.votes[side]! += row.votes;
    if (row.mine) poll.mine = row.team;
    if (row.matchId !== match.id) await adopt(db, match);
  }
  return polls;
}

/** "Who will win?" on real matches to come. One vote per fan, which can be changed until the match starts. */
export function pollRoutes(db: Db, recent: Recent, optional: RequestHandler, required: RequestHandler, limit: (key: string) => Promise<void>): Router {
  const router = Router();

  router.get("/", optional, async (req, res) => {
    res.set("Cache-Control", "no-store").json({ polls: await pollsFor(db, recent.matches, req.user?.id ?? null) });
  });

  router.post("/:id", required, async (req, res) => {
    const { team } = parse(Vote, req.body);
    const user = req.user!;
    await limit(`vote:${user.id}`);
    const match = recent.matches.find((m) => m.id === req.params.id || fixtureId(m) === req.params.id);
    if (!match) throw new HttpError(404, "no_such_match", "There is no poll for this match.");
    if (!match.teams.includes(team)) throw new HttpError(400, "no_such_team", "That team is not playing in this match.");
    if (!isOpen(match)) throw new HttpError(409, "closed", "Voting has closed because this match has started.");
    if (fixtureId(match) !== match.id) await adopt(db, match);
    await db.query(
      `INSERT INTO winner_votes (match_id, user_id, team) VALUES ($1, $2, $3)
       ON CONFLICT (match_id, user_id) DO UPDATE SET team = excluded.team, voted_at = now()`,
      [match.id, user.id, team],
    );
    res.json({ poll: (await pollsFor(db, [match], user.id))[match.id] });
  });

  return router;
}
