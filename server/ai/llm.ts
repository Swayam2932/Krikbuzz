import { config } from "../config";

interface Provider {
  name: string;
  url: string;
  key: string;
  model: string;
  extra: Record<string, unknown>;
  /** On a free plan, so commentary may use only part of the quota and the rest is kept for fans. */
  free: boolean;
  retryAt: number;
  /** Until then it goes to the back of the queue, because it was slow. It still gets asked when no other can answer. */
  slowUntil: number;
  failures: number;
  /** Requests left today and the daily limit, as the provider last reported them. */
  quota: { left: number; limit: number } | null;
  answered: number;
  failed: number;
}

export interface LlmRequest {
  purpose: "commentary" | "bank" | "summary" | "ask" | "moderation";
  system: string;
  user: string;
  maxTokens: number;
  timeoutMs: number;
}

export interface Llm {
  readonly enabled: boolean;
  /** Returns the parsed JSON reply, or null when no provider could answer in time. Never throws. */
  json(req: LlmRequest): Promise<unknown>;
  /** True while commentary is inside its share of the daily calls. */
  canSpend(purpose: LlmRequest["purpose"]): boolean;
  /** The least time to leave between background calls to the provider in use. */
  backgroundGapMs(): number;
  status(): { providers: { name: string; model: string; ready: boolean; answered: number; failed: number; quota: Provider["quota"]; lastError: string | null }[]; callsToday: number };
}

/** Every provider here speaks the same chat completions format. They are tried in this order. */
function providersFromEnv(env = process.env): Provider[] {
  const make = (name: string, url: string, key: string | undefined, model: string, extra = {}, free = false): Provider[] =>
    key ? [{ name, url, key, model, extra, free, retryAt: 0, slowUntil: 0, failures: 0, quota: null, answered: 0, failed: 0 }] : [];
  return [
    ...make(
      "gemini",
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      env.GEMINI_API_KEY,
      env.GEMINI_MODEL || "gemini-3.1-flash-lite",
      { reasoning_effort: "minimal" },
    ),
    // The same key with another model, because Google often overloads one while the other still answers.
    ...make(
      "gemini-backup",
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      env.GEMINI_API_KEY,
      env.GEMINI_BACKUP_MODEL || "gemini-3.5-flash-lite",
      { reasoning_effort: "minimal" },
    ),
    ...make(
      "groq",
      "https://api.groq.com/openai/v1/chat/completions",
      env.GROQ_API_KEY,
      env.GROQ_MODEL || "openai/gpt-oss-20b",
      { reasoning_effort: "low" },
      true,
    ),
    ...make(
      "openrouter",
      "https://openrouter.ai/api/v1/chat/completions",
      env.OPENROUTER_API_KEY,
      env.OPENROUTER_MODEL || "openrouter/free",
      {},
      true,
    ),
    ...(env.LLM_BASE_URL
      ? make("custom", `${env.LLM_BASE_URL.replace(/\/$/, "")}/chat/completions`, env.LLM_API_KEY || "none", env.LLM_MODEL || "default")
      : []),
  ];
}

export function parseJson(text: string): unknown {
  const start = text.search(/[[{]/);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const shortError = (message: string | undefined) =>
  message ? [message.match(/^HTTP \d+/)?.[0] ?? (/timeout|aborted/.test(message) ? "too slow" : "no usable reply"), message.match(/"status":\s*"([A-Z_]+)"/)?.[1], /FreeTier/i.test(message) && "(free tier limit)"].filter(Boolean).join(" ") : null;

const SLOW_MS = 10_000;
const HEDGE_MS = 1200;

/** The first usable reply, or null once every request has failed. */
function firstReply(tasks: Iterable<Promise<unknown>>): Promise<unknown> {
  return new Promise((done) => {
    const all = [...tasks];
    for (const task of all) void task.then((reply) => reply !== null && done(reply));
    void Promise.all(all).then(() => done(null));
  });
}

export function createLlm(providers = providersFromEnv(), fetcher: typeof fetch = fetch): Llm {
  let day = "";
  let calls = 0;
  let commentaryCalls = 0;
  const lastError = new Map<string, string>();

  const rollDay = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== day) [day, calls, commentaryCalls] = [today, 0, 0];
  };
  const background = (p: LlmRequest["purpose"]) => p === "commentary" || p === "bank" || p === "summary";

  /**
   * On a free plan the line bank comes first: a few dozen calls give every kind of ball an AI line.
   * Live lines for each ball cost far more, so they need a roomy quota that is still mostly unused.
   */
  const usable = (p: Provider, purpose: LlmRequest["purpose"]) => {
    if (p.retryAt > Date.now()) return false;
    if (!p.free || !background(purpose)) return true;
    if (!p.quota) return purpose !== "commentary";
    const share = p.quota.left / p.quota.limit;
    return purpose === "commentary" ? p.quota.limit >= 500 && share > 0.75 : share > 0.5;
  };

  const canSpend: Llm["canSpend"] = (purpose) => {
    rollDay();
    if (!providers.some((p) => usable(p, purpose))) return false;
    if (calls >= config.llm.dailyCalls) return false;
    return !background(purpose) || commentaryCalls < Math.min(config.llm.dailyCalls * config.llm.commentaryShare, config.llm.maxCommentaryCalls);
  };

  /** Skips a provider for a while: as long as it asked for, or longer after each failure in a row. */
  const rest = (p: Provider, asked = 0) => {
    p.failures += 1;
    p.retryAt = Date.now() + (asked > 0 ? asked : Math.min(300_000, 5_000 * 2 ** p.failures));
  };

  async function call(p: Provider, req: LlmRequest, signal: AbortSignal): Promise<unknown> {
    const res = await fetcher(p.url, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${p.key}` },
      body: JSON.stringify({
        model: p.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        // Room to think, for models that count their reasoning as output.
        max_tokens: req.maxTokens + 600,
        temperature: req.purpose === "ask" || req.purpose === "moderation" ? 0 : 0.9,
        response_format: { type: "json_object" },
        ...p.extra,
      }),
    });
    const limit = Number(res.headers.get("x-ratelimit-limit-requests"));
    const left = res.headers.get("x-ratelimit-remaining-requests");
    if (limit > 0 && left !== null) p.quota = { limit, left: Number(left) };
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 2000);
      // The model wrote broken JSON this once. The provider itself is fine.
      if (detail.includes("json_validate_failed")) throw new Error("reply was not JSON");
      // Rest a provider that is out of quota, for as long as it asks. Back off on other errors.
      rest(p, Number(res.headers.get("retry-after")) * 1000);
      throw new Error(`HTTP ${res.status} ${detail}`);
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const parsed = parseJson(body.choices?.[0]?.message?.content ?? "");
    if (parsed === null) throw new Error("reply was not JSON");
    p.failures = 0;
    return parsed;
  }

  return {
    enabled: providers.length > 0,
    canSpend,
    backgroundGapMs: () => (providers.find((p) => usable(p, "bank"))?.free ? 15_000 : 5_000),
    async json(req) {
      if (!canSpend(req.purpose)) return null;
      const deadline = Date.now() + req.timeoutMs;

      const attempt = async (p: Provider, ms: number): Promise<unknown> => {
        calls += 1;
        if (background(req.purpose)) commentaryCalls += 1;
        try {
          const reply = await call(p, req, AbortSignal.timeout(Math.round(ms)));
          p.answered += 1;
          return reply;
        } catch (err) {
          const message = (err as Error).message;
          if ((err as Error).name === "TimeoutError") p.slowUntil = Date.now() + SLOW_MS;
          p.failed += 1;
          if (lastError.get(p.name) !== message) console.warn(`[llm] ${p.name} ${req.purpose}: ${message}`);
          lastError.set(p.name, message);
          return null;
        }
      };

      const running = new Set<Promise<unknown>>();
      const slow = (p: Provider) => p.slowUntil > Date.now();
      const queue = [...providers.filter((p) => !slow(p)), ...providers.filter(slow)];
      for (const [i, p] of queue.entries()) {
        const left = deadline - Date.now();
        if (!usable(p, req.purpose) || left < 200) continue;
        const others = queue.slice(i + 1).some((next) => usable(next, req.purpose));
        if (background(req.purpose)) {
          // Nobody is waiting, so one provider at a time. A slow one may use half of the time left.
          const reply = await attempt(p, others ? left / 2 : left);
          if (reply !== null) return reply;
          continue;
        }
        // A fan is waiting. If this provider has not answered soon, ask the next one as well.
        const task: Promise<unknown> = attempt(p, left).finally(() => running.delete(task));
        running.add(task);
        const patience = others ? new Promise((r) => setTimeout(r, HEDGE_MS, null)) : null;
        const reply = await (patience ? Promise.race([firstReply(running), patience]) : firstReply(running));
        if (reply !== null) return reply;
        // Still thinking: let the next questions go straight to a quicker provider for a while.
        if (running.has(task)) p.slowUntil = Date.now() + SLOW_MS;
      }
      return firstReply(running);
    },
    status() {
      rollDay();
      return {
        callsToday: calls,
        providers: providers.map((p) => ({
          name: p.name,
          model: p.model,
          ready: p.retryAt <= Date.now(),
          answered: p.answered,
          failed: p.failed,
          quota: p.quota,
          // Only the code and Google's short name for the error. The full text stays in the server log.
          lastError: shortError(lastError.get(p.name)),
        })),
      };
    },
  };
}
