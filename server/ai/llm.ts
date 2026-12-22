import { config } from "../config";

interface Provider {
  name: string;
  url: string;
  key: string;
  model: string;
  extra: Record<string, unknown>;
  retryAt: number;
  failures: number;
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
  status(): { providers: { name: string; model: string; ready: boolean; lastError: string | null }[]; callsToday: number };
}

/** Every provider here speaks the same chat completions format. They are tried in this order. */
function providersFromEnv(env = process.env): Provider[] {
  const make = (name: string, url: string, key: string | undefined, model: string, extra = {}): Provider[] =>
    key ? [{ name, url, key, model, extra, retryAt: 0, failures: 0 }] : [];
  return [
    ...make(
      "gemini",
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      env.GEMINI_API_KEY,
      env.GEMINI_MODEL || "gemini-2.5-flash-lite",
      { reasoning_effort: env.GEMINI_REASONING || "none" },
    ),
    // The same key with a newer model, in case Google does not offer the first one to this account.
    ...make(
      "gemini-backup",
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      env.GEMINI_API_KEY,
      env.GEMINI_BACKUP_MODEL || "gemini-3.1-flash-lite",
      { reasoning_effort: "minimal" },
    ),
    ...make(
      "groq",
      "https://api.groq.com/openai/v1/chat/completions",
      env.GROQ_API_KEY,
      env.GROQ_MODEL || "openai/gpt-oss-20b",
      { reasoning_effort: "low" },
    ),
    ...make(
      "openrouter",
      "https://openrouter.ai/api/v1/chat/completions",
      env.OPENROUTER_API_KEY,
      env.OPENROUTER_MODEL || "openrouter/free",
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
  message ? [message.match(/^HTTP \d+/)?.[0] ?? "no usable reply", message.match(/"status":\s*"([A-Z_]+)"/)?.[1]].filter(Boolean).join(" ") : null;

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

  const canSpend: Llm["canSpend"] = (purpose) => {
    rollDay();
    if (!providers.some((p) => p.retryAt <= Date.now())) return false;
    if (calls >= config.llm.dailyCalls) return false;
    return !background(purpose) || commentaryCalls < config.llm.dailyCalls * config.llm.commentaryShare;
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
        max_tokens: req.maxTokens,
        temperature: req.purpose === "ask" || req.purpose === "moderation" ? 0 : 0.9,
        response_format: { type: "json_object" },
        ...p.extra,
      }),
    });
    if (!res.ok) {
      // Rest a provider that is out of quota, for as long as it asks. Back off on other errors.
      const wait = Number(res.headers.get("retry-after")) * 1000;
      p.failures += 1;
      p.retryAt = Date.now() + (wait > 0 ? wait : Math.min(600_000, 5_000 * 2 ** p.failures));
      throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 400)}`);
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
    async json(req) {
      if (!canSpend(req.purpose)) return null;
      const deadline = Date.now() + req.timeoutMs;
      for (const p of providers) {
        const left = deadline - Date.now();
        if (p.retryAt > Date.now() || left < 200) continue;
        calls += 1;
        if (background(req.purpose)) commentaryCalls += 1;
        try {
          return await call(p, req, AbortSignal.timeout(left));
        } catch (err) {
          const message = (err as Error).message;
          if (lastError.get(p.name) !== message) console.warn(`[llm] ${p.name} ${req.purpose}: ${message}`);
          lastError.set(p.name, message);
        }
      }
      return null;
    },
    status() {
      rollDay();
      return {
        callsToday: calls,
        providers: providers.map((p) => ({
          name: p.name,
          model: p.model,
          ready: p.retryAt <= Date.now(),
          // Only the code and Google's short name for the error. The full text stays in the server log.
          lastError: shortError(lastError.get(p.name)),
        })),
      };
    },
  };
}
