const env = process.env;
const num = (name: string, fallback: number) => {
  const n = Number(env[name]);
  return env[name] && Number.isFinite(n) ? n : fallback;
};

export const config = {
  port: num("PORT", 3000),
  production: env.NODE_ENV === "production",
  databaseUrl: env.DATABASE_URL || null,
  /** Where the embedded database lives when DATABASE_URL is not set. Local development only. */
  dataDir: env.DATA_DIR || "./data/pg",
  /** Push services require a contact address. Render sets RENDER_EXTERNAL_URL by itself. */
  publicUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || "https://localhost",
  redisUrl: env.REDIS_URL || null,
  jwtSecret: env.JWT_SECRET || null,
  adminEmail: env.ADMIN_EMAIL || null,
  adminPassword: env.ADMIN_PASSWORD || null,
  /** The demo promises a ball every 3 seconds. The spare time covers a slow moment on a small server. */
  ballIntervalMs: Math.min(num("BALL_INTERVAL_MS", 2300), 2900),
  /** How long balls stay in the database, and so how long a fan can be away and still miss nothing. */
  ballRetentionHours: num("BALL_RETENTION_HOURS", 72),
  llm: {
    dailyCalls: num("LLM_DAILY_CALLS", 900),
    /** Share of the daily calls that commentary may use. The rest is kept for chat moderation and Ask. */
    commentaryShare: num("LLM_COMMENTARY_SHARE", 0.5),
    /** Hard stop for commentary spending, about 8 hours of someone watching. After it, lines are reused. */
    maxCommentaryCalls: num("LLM_MAX_COMMENTARY_CALLS", 6000),
    /** Gap between live commentary calls. Each call covers every ball bowled since the last one. */
    commentaryGapMs: num("LLM_COMMENTARY_GAP_MS", 8000),
  },
};
