import * as webpush from "web-push";
import { factLine } from "../shared/simulator";
import type { Ball } from "../shared/types";
import { setting } from "./auth";
import { config } from "./config";
import type { Db } from "./db";
import { HttpError } from "./errors";
import { replayOf } from "./replays";

/** Alerts stop by themselves, because the demo match never ends. */
const HOURS = 2;
const MIN_GAP_MS = 60_000;

/** Only the browser vendors' push services, so the server cannot be made to call other addresses. */
const PUSH_HOSTS = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

export class Push {
  private last = new Map<string, number>();

  private constructor(
    private db: Db,
    readonly publicKey: string,
    private privateKey: string,
  ) {}

  static async create(db: Db) {
    const keys = await setting(db, "vapid", () => webpush.generateVAPIDKeys());
    return new Push(db, keys.publicKey, keys.privateKey);
  }

  async subscribe(matchId: string, sub: webpush.PushSubscription) {
    const url = new URL(sub.endpoint);
    if (url.protocol !== "https:" || !PUSH_HOSTS.test(url.hostname))
      throw new HttpError(400, "unknown_push_service", "This browser's push service is not supported.");
    const [row] = await this.db.query<{ expires_at: Date }>(
      `INSERT INTO push_subscriptions (endpoint, match_id, data, expires_at)
       VALUES ($1, $2, $3::jsonb, now() + interval '${HOURS} hours')
       ON CONFLICT (endpoint) DO UPDATE SET match_id = $2, data = $3::jsonb, expires_at = excluded.expires_at
       RETURNING expires_at`,
      [sub.endpoint, matchId, JSON.stringify(sub)],
    );
    return { expiresAt: row!.expires_at };
  }

  async unsubscribe(endpoint: string) {
    await this.db.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
  }

  async wicket(ball: Ball) {
    if (Date.now() - (this.last.get(ball.matchId) ?? 0) < MIN_GAP_MS) return;
    this.last.set(ball.matchId, Date.now());
    await this.db.query("DELETE FROM push_subscriptions WHERE expires_at < now()");
    const subs = await this.db.query<{ endpoint: string; data: webpush.PushSubscription }>(
      "SELECT endpoint, data FROM push_subscriptions WHERE match_id = $1",
      [ball.matchId],
    );
    const payload = JSON.stringify({
      title: `${replayOf(ball.matchId) ? "Replay: wicket!" : "Wicket!"} ${ball.batting} ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`,
      body: factLine(ball),
      url: `/#/${ball.matchId}/live`,
    });
    const options = {
      TTL: 60,
      vapidDetails: { subject: config.publicUrl, publicKey: this.publicKey, privateKey: this.privateKey },
    };
    await Promise.all(
      subs.map(({ endpoint, data }) =>
        webpush.sendNotification(data, payload, options).catch(async (err: { statusCode?: number }) => {
          if (err.statusCode === 404 || err.statusCode === 410) await this.unsubscribe(endpoint);
        }),
      ),
    );
  }
}
