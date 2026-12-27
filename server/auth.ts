import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextFunction, Request, Response } from "express";
import { SignJWT, jwtVerify } from "jose";
import type { User } from "../shared/types";
import { config } from "./config";
import type { Db } from "./db";
import { HttpError } from "./errors";

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt, 64)).toString("hex")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":") as [string, string];
  return timingSafeEqual(await derive(password, Buffer.from(salt, "hex"), 64), Buffer.from(hash, "hex"));
}

/** Reads a stored setting, or creates it once. Every instance ends up with the same value. */
export async function setting<T>(db: Db, key: string, create: () => T): Promise<T> {
  await db.query("INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT DO NOTHING", [key, JSON.stringify(create())]);
  return (await db.query<{ value: T }>("SELECT value FROM settings WHERE key = $1", [key]))[0]!.value;
}

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

const COLUMNS = "id, email, name, role";

export class Auth {
  private constructor(
    private db: Db,
    private secret: Uint8Array,
    private decoyHash: string,
  ) {}

  static async create(db: Db): Promise<Auth> {
    const secret = config.jwtSecret ?? (await setting(db, "jwt_secret", () => randomBytes(48).toString("base64url")));
    const auth = new Auth(db, new TextEncoder().encode(secret), await hashPassword("decoy"));
    if (config.adminEmail && config.adminPassword) {
      await db.query(
        `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Match admin', $2, 'admin')
         ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = excluded.password_hash`,
        [config.adminEmail.toLowerCase(), await hashPassword(config.adminPassword)],
      );
    }
    return auth;
  }

  /** Everyone who signs up is a fan. The only admin is the one named in the server's settings. */
  async signup(email: string, password: string, name: string) {
    const rows = await this.db.query<User>(
      `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING ${COLUMNS}`,
      [email, name, await hashPassword(password)],
    );
    if (!rows[0]) throw new HttpError(409, "email_taken", "An account with this email already exists. Log in instead.");
    return { token: await this.token(rows[0]), user: rows[0] };
  }

  async login(email: string, password: string) {
    const [row] = await this.db.query<User & { password_hash: string }>(
      `SELECT ${COLUMNS}, password_hash FROM users WHERE email = $1`,
      [email],
    );
    // Unknown emails take as long as wrong passwords, so timing does not reveal who has an account.
    const ok = await checkPassword(password, row?.password_hash ?? this.decoyHash);
    if (!row || !ok) throw new HttpError(401, "bad_credentials", "That email and password do not match.");
    const { password_hash: _, ...user } = row;
    return { token: await this.token(user), user };
  }

  /** For changes that a borrowed phone should not be able to make. */
  async confirm(userId: string, password: string) {
    const [row] = await this.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [userId]);
    if (!row || !(await checkPassword(password, row.password_hash))) throw new HttpError(403, "wrong_password", "That is not your current password.");
  }

  private token(user: User) {
    return new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(user.id).setIssuedAt().setExpirationTime("7d").sign(this.secret);
  }

  /** The role is read from the database on every request, never from the token. */
  private async identify(req: Request): Promise<User | null> {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1];
    if (!token) return null;
    const payload = await jwtVerify(token, this.secret, { algorithms: ["HS256"] }).catch(() => null);
    if (!payload?.payload.sub) return null;
    return (await this.db.query<User>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [payload.payload.sub]))[0] ?? null;
  }

  optional = async (req: Request, _res: Response, next: NextFunction) => {
    req.user = (await this.identify(req)) ?? undefined;
    next();
  };

  required = async (req: Request, _res: Response, next: NextFunction) => {
    req.user = (await this.identify(req)) ?? undefined;
    if (!req.user) throw new HttpError(401, "login_required", "Log in to do this.");
    next();
  };

  admin = async (req: Request, _res: Response, next: NextFunction) => {
    req.user = (await this.identify(req)) ?? undefined;
    if (!req.user) throw new HttpError(401, "login_required", "Log in to do this.");
    if (req.user.role !== "admin") throw new HttpError(403, "admin_only", "Only an admin can do this.");
    next();
  };
}
