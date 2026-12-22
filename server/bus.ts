import { Redis } from "ioredis";
import type { ServerMessage } from "../shared/types";

export type BusHandler = (matchId: string, message: ServerMessage) => void;

/**
 * Carries every event to every server instance. With one instance it is a function call.
 * With REDIS_URL set, instances share events over Redis pub/sub.
 */
export interface Bus {
  readonly shared: boolean;
  publish(matchId: string, message: ServerMessage): void;
  /** Counts an event against a limit across all instances. Resolves true when it is allowed. */
  allow(key: string, limit: number, windowMs: number): Promise<boolean>;
  close(): Promise<void>;
}

const CHANNEL = "krikbuzz:events";

/** Sliding window: each key keeps the times of its recent events. */
export class MemoryLimiter {
  private hits = new Map<string, number[]>();

  allow(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    const ok = recent.length < limit;
    if (ok) recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) {
      for (const [k, times] of this.hits) if ((times.at(-1) ?? 0) < now - 3_600_000) this.hits.delete(k);
    }
    return ok;
  }
}

export function localBus(handler: BusHandler): Bus {
  const limiter = new MemoryLimiter();
  return {
    shared: false,
    publish: handler,
    allow: async (key, limit, windowMs) => limiter.allow(key, limit, windowMs),
    close: async () => {},
  };
}

const ALLOW_SCRIPT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 0 end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

export async function redisBus(url: string, handler: BusHandler): Promise<Bus> {
  const pub = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: true });
  const sub = new Redis(url, { lazyConnect: true });
  const fallback = new MemoryLimiter();
  for (const client of [pub, sub]) client.on("error", (err) => console.error("[redis]", err.message));
  sub.on("message", (_channel, raw) => {
    const { matchId, message } = JSON.parse(raw) as { matchId: string; message: ServerMessage };
    handler(matchId, message);
  });
  await Promise.all([pub.connect(), sub.connect()]);
  await sub.subscribe(CHANNEL);

  return {
    shared: true,
    publish(matchId, message) {
      // If Redis is down, fans on this instance still get the event. Others catch up from the database.
      pub.publish(CHANNEL, JSON.stringify({ matchId, message })).catch(() => handler(matchId, message));
    },
    async allow(key, limit, windowMs) {
      const now = Date.now();
      try {
        const member = `${now}:${Math.random()}`;
        return (await pub.eval(ALLOW_SCRIPT, 1, `krikbuzz:limit:${key}`, now, windowMs, limit, member)) === 1;
      } catch {
        return fallback.allow(key, limit, windowMs, now);
      }
    },
    async close() {
      pub.disconnect();
      sub.disconnect();
    },
  };
}
