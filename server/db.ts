import { mkdirSync } from "node:fs";
import pg from "pg";
import { config } from "./config";
import { SCHEMA } from "./schema";

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

/** Hosted databases need TLS. Their private hostnames (no dots) and localhost do not. */
function connection(url: string): pg.PoolConfig {
  const parsed = new URL(url);
  const mode = parsed.searchParams.get("sslmode");
  parsed.searchParams.delete("sslmode");
  const local = !parsed.hostname.includes(".") || parsed.hostname === "127.0.0.1";
  const ssl = mode === "disable" || (local && !mode) ? false : { rejectUnauthorized: mode === "verify-full" };
  return { connectionString: parsed.toString(), ssl };
}

async function postgres(url: string): Promise<Db> {
  const pool = new pg.Pool({ ...connection(url), max: 8, connectionTimeoutMillis: 8000, statement_timeout: 15000 });
  pool.on("error", (err) => console.error("[db] idle connection failed:", err.message));
  await pool.query(SCHEMA);
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    close: () => pool.end(),
  };
}

/** Postgres compiled to WebAssembly, so the app and its tests run with nothing installed. */
async function embedded(dir: string | null): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) mkdirSync(dir, { recursive: true });
  const lite = dir ? new PGlite(dir) : new PGlite();
  await lite.exec(SCHEMA);
  return {
    query: async (sql, params) => (await lite.query(sql, params)).rows as never,
    close: () => lite.close(),
  };
}

export async function openDb(url = config.databaseUrl): Promise<Db> {
  if (url === "memory:") return embedded(null);
  if (url) return postgres(url);
  if (config.production) throw new Error("DATABASE_URL is required in production");
  console.log(`[db] DATABASE_URL is not set, using the embedded database in ${config.dataDir}`);
  return embedded(config.dataDir);
}
