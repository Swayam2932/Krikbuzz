import { Router } from "express";
import { z } from "zod";
import type { Account, Prediction, User } from "../shared/types";
import { moderate } from "./ai/moderation";
import type { Llm } from "./ai/llm";
import { hashPassword, type Auth } from "./auth";
import type { Db } from "./db";
import { HttpError, parse } from "./errors";
import { POINTS } from "./predictions";

const Name = z.object({ name: z.string().trim().min(1).max(40) });
const Password = z.object({ current: z.string().min(1).max(200), next: z.string().min(8).max(200) });
const Remove = z.object({ password: z.string().min(1).max(200) });

/** A fan's own page. Every route here already has a logged-in user. */
export function accountRoutes(db: Db, auth: Auth, llm: Llm, limit: (key: string) => Promise<void>): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    const user = req.user!;
    const [[row], [stats], predictions] = await Promise.all([
      db.query<{ joined: Date }>("SELECT created_at AS joined FROM users WHERE id = $1", [user.id]),
      db.query<Account["stats"]>(
        `SELECT (count(*) FILTER (WHERE status <> 'void'))::int AS predictions,
                (count(*) FILTER (WHERE points = ${POINTS.exact}))::int AS exact,
                (count(*) FILTER (WHERE points = ${POINTS.near}))::int AS near,
                coalesce(sum(points), 0)::int AS points,
                (SELECT count(*) FROM chat_messages WHERE user_id = $1)::int AS messages
         FROM predictions WHERE user_id = $1`,
        [user.id],
      ),
      db.query<Prediction>("SELECT round, innings, over_no AS over, bucket, runs, points, status FROM predictions WHERE user_id = $1 ORDER BY id DESC LIMIT 10", [user.id]),
    ]);
    const body: Account = { user, joined: new Date(row!.joined).toISOString(), stats: stats!, predictions };
    res.set("Cache-Control", "no-store").json(body);
  });

  router.post("/name", async (req, res) => {
    const { name } = parse(Name, req.body);
    await limit(`name:${req.user!.id}`);
    // Names show in chat and on the leaderboard, so they follow the chat rules.
    if (!(await moderate(llm, name)).allowed) throw new HttpError(422, "blocked", "Please choose a different name.");
    const [user] = await db.query<User>("UPDATE users SET name = $2 WHERE id = $1 RETURNING id, email, name, role", [req.user!.id, name]);
    res.json({ user });
  });

  router.post("/password", async (req, res) => {
    const { current, next } = parse(Password, req.body);
    await limit(`password:${req.user!.id}`);
    await auth.confirm(req.user!.id, current);
    await db.query("UPDATE users SET password_hash = $2 WHERE id = $1", [req.user!.id, await hashPassword(next)]);
    res.json({ ok: true });
  });

  router.post("/delete", async (req, res) => {
    const { password } = parse(Remove, req.body);
    const { id, role } = req.user!;
    await limit(`password:${id}`);
    if (role === "admin") throw new HttpError(409, "admin_account", "The match admin's account is set up on the server and cannot be deleted here.");
    await auth.confirm(id, password);
    // One statement, so an account is never left half deleted.
    await db.query(
      `WITH p AS (DELETE FROM predictions WHERE user_id = $1), c AS (DELETE FROM chat_messages WHERE user_id = $1),
            v AS (DELETE FROM winner_votes WHERE user_id = $1)
       DELETE FROM users WHERE id = $1`,
      [id],
    );
    res.json({ ok: true });
  });

  return router;
}
