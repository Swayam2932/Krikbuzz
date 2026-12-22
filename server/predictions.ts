import type { Bucket, LeaderboardEntry, Prediction } from "../shared/types";
import type { Db } from "./db";
import { HttpError } from "./errors";
import type { MatchFeed } from "./feed";

export const POINTS = { exact: 10, near: 3 };

const BUCKET_INDEX = (column: string) => `array_position(ARRAY['0-5','6-10','11+'], ${column})`;

const CLOSED = {
  started: "That over has already started, so predictions for it are locked.",
  too_early: "That over is not open yet. Predict the next over.",
  no_such_over: "This match does not have that over.",
};

export async function predict(
  db: Db,
  feed: MatchFeed,
  userId: string,
  input: { innings: 1 | 2; over: number; bucket: Bucket },
): Promise<Prediction> {
  const open = feed.resolveOver(input.innings, input.over);
  if ("closed" in open) throw new HttpError(409, open.closed === "started" ? "locked" : open.closed, CLOSED[open.closed]);
  const key = [feed.match.id, open.round, input.innings, input.over];
  // One statement both checks the lock and saves, so an over that starts at this moment cannot slip through.
  // The unique constraint stops a second prediction even if two requests arrive together.
  const rows = await db.query(
    `INSERT INTO predictions (match_id, round, innings, over_no, user_id, bucket)
     SELECT $1, $2, $3, $4, $5, $6
     WHERE NOT EXISTS (SELECT 1 FROM balls WHERE match_id = $1 AND round = $2 AND innings = $3 AND over_no = $4)
     ON CONFLICT DO NOTHING RETURNING id`,
    [...key, userId, input.bucket],
  );
  if (!rows.length) {
    const existing = await db.query(
      "SELECT 1 FROM predictions WHERE match_id = $1 AND round = $2 AND innings = $3 AND over_no = $4 AND user_id = $5",
      [...key, userId],
    );
    if (existing.length) throw new HttpError(409, "already_predicted", "You have already predicted this over.");
    throw new HttpError(409, "locked", CLOSED.started);
  }
  return { ...input, round: open.round, runs: null, points: null, status: "open" };
}

/** Scores every finished over that still has open predictions. Safe to run again at any time. */
export async function settle(db: Db, matchId: string) {
  await db.query(
    `UPDATE predictions p
     SET status = 'scored', runs = o.runs,
         points = CASE abs(${BUCKET_INDEX("p.bucket")} - ${BUCKET_INDEX("o.bucket")})
                    WHEN 0 THEN ${POINTS.exact} WHEN 1 THEN ${POINTS.near} ELSE 0 END
     FROM (
       SELECT round, innings, over_no, runs,
              CASE WHEN runs <= 5 THEN '0-5' WHEN runs <= 10 THEN '6-10' ELSE '11+' END AS bucket
       FROM (
         SELECT b.round, b.innings, b.over_no, sum((b.data->>'runs')::int)::int AS runs
         FROM balls b
         WHERE b.match_id = $1 AND (b.round, b.innings, b.over_no) IN
           (SELECT round, innings, over_no FROM predictions WHERE match_id = $1 AND status = 'open')
         GROUP BY 1, 2, 3 HAVING bool_or(b.over_end)
       ) totals
     ) o
     WHERE p.match_id = $1 AND p.status = 'open'
       AND p.round = o.round AND p.innings = o.innings AND p.over_no = o.over_no`,
    [matchId],
  );
  // The innings ended before this over was bowled, so nobody wins or loses points on it.
  await db.query(
    `UPDATE predictions p SET status = 'void', points = 0
     WHERE p.match_id = $1 AND p.status = 'open' AND EXISTS (
       SELECT 1 FROM balls b
       WHERE b.match_id = $1 AND b.round = p.round AND b.innings = p.innings
         AND b.over_no < p.over_no AND (b.data->>'inningsEnd')::boolean)`,
    [matchId],
  );
}

/** Ranks fans for one round, or for every round of the match when `round` is null. */
export async function leaderboard(db: Db, matchId: string, round: number | null, userId: string | null = null) {
  const rows = await db.query<LeaderboardEntry>(
    `WITH totals AS (
       SELECT user_id, coalesce(sum(points), 0)::int AS points,
              (count(*) FILTER (WHERE points = ${POINTS.exact}))::int AS correct,
              count(*)::int AS predictions
       FROM predictions
       WHERE match_id = $1 AND status <> 'void' AND ($2::int IS NULL OR round = $2::int)
       GROUP BY user_id
     ), ranked AS (
       SELECT *, (rank() OVER (ORDER BY points DESC, correct DESC))::int AS rank FROM totals
     )
     SELECT r.rank, r.user_id AS "userId", u.name, r.points, r.correct, r.predictions
     FROM ranked r JOIN users u ON u.id = r.user_id
     WHERE r.rank <= 50 OR r.user_id = $3::uuid
     ORDER BY r.rank, r.predictions, u.name LIMIT 101`,
    [matchId, round, userId],
  );
  return { entries: rows.slice(0, 50), me: rows.find((r) => r.userId === userId) ?? null };
}

export async function myPredictions(db: Db, matchId: string, userId: string): Promise<Prediction[]> {
  return db.query<Prediction>(
    `SELECT round, innings, over_no AS over, bucket, runs, points, status FROM predictions
     WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 40`,
    [matchId, userId],
  );
}
