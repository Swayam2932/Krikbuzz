import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeLlm, startServer, until } from "./helpers";

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  s = await startServer({ llm: fakeLlm((req) => (req.purpose === "moderation" ? { verdict: req.user.includes("subtle") ? "block" : "allow" } : null)) });
});
afterAll(() => s.close());

describe("health and accounts", () => {
  it("GET /api/health", async () => {
    expect((await s.get("/health")).body).toEqual({ status: "ok" });
  });

  it("signs up and logs in, and never returns the password", async () => {
    const account = { email: "Ravi@Example.com", password: "password123", name: "Ravi" };
    const signup = await s.post("/auth/signup", account);
    expect(signup.status).toBe(201);
    expect(signup.body.user).toMatchObject({ email: "ravi@example.com", name: "Ravi", role: "fan" });
    const login = await s.post("/auth/login", { email: account.email, password: account.password });
    expect(login.status).toBe(200);
    expect(login.body.token).toEqual(expect.any(String));
    expect(JSON.stringify([signup.body, login.body])).not.toMatch(/password|hash/);
    expect((await s.get("/auth/me", login.body.token)).body.user.name).toBe("Ravi");
    expect((await s.post("/auth/signup", account)).status).toBe(409);
    expect((await s.post("/auth/login", { ...account, password: "wrong-one" })).status).toBe(401);
  });

  it("refuses an abusive name, and accepts ordinary ones", async () => {
    const send = (name: string, n: number) => s.post("/auth/signup", { email: `name${n}@example.com`, password: "password123", name });
    expect(await send("fuck you", 1)).toMatchObject({ status: 422, body: { code: "blocked" } });
    for (const [i, name] of ["Test User 1", "Priya D'Souza", "A. K. Singh", "Dickson", "सचिन"].entries()) expect((await send(name, i + 2)).status, name).toBe(201);
  });

  it("rejects bad input and bad tokens", async () => {
    expect((await s.post("/auth/signup", { email: "nope", password: "password123", name: "X" })).status).toBe(400);
    expect((await s.post("/auth/signup", { email: "a@b.co", password: "short", name: "X" })).status).toBe(400);
    expect((await s.get("/auth/me")).status).toBe(401);
    expect((await s.get("/auth/me", "junk.junk.junk")).status).toBe(401);
  });

  it("ignores a role sent at sign-up, and keeps simulate for admins", async () => {
    const res = await s.post("/auth/signup", { email: "sneaky@example.com", password: "password123", name: "S", role: "admin" });
    expect(res.body.user.role).toBe("fan");
    expect((await s.post("/matches/demo/simulate", {})).status).toBe(401);
    expect((await s.post("/matches/demo/simulate", {}, res.body.token)).status).toBe(403);
    await s.db.query("UPDATE users SET role = 'admin' WHERE email = 'sneaky@example.com'");
    const before = s.feed.lastSeq;
    const ok = await s.post("/matches/demo/simulate", { balls: 3 }, res.body.token);
    expect(ok.body).toMatchObject({ running: true, bowled: 3, lastSeq: before + 3 });
    expect((await s.post("/matches/demo/simulate", { action: "stop" }, res.body.token)).status).toBe(409);
  });
});

describe("matches and balls", () => {
  it("lists the demo match as live", async () => {
    const { body } = await s.get("/matches");
    expect(body.matches.find((m: { id: string }) => m.id === "demo")).toMatchObject({ status: "live", loop: true });
    expect((await s.get("/matches/nope")).status).toBe(404);
  });

  it("returns every ball after since, in order", async () => {
    await s.bowl(10);
    const all = (await s.get("/matches/demo/balls?since=0")).body.balls;
    expect(all.map((b: { seq: number }) => b.seq)).toEqual(all.map((_: unknown, i: number) => i + 1));
    const since = all.at(-4).seq;
    expect((await s.get(`/matches/demo/balls?since=${since}`)).body.balls).toHaveLength(3);
    expect((await s.get(`/matches/demo/balls?since=${s.feed.lastSeq}`)).body.balls).toEqual([]);
    expect((await s.get("/matches/demo/balls?since=abc")).status).toBe(400);
  });
});

describe("catch-up", () => {
  it("sums up the match so far, and says when there is nothing to sum up", async () => {
    const { status, body } = await s.get("/matches/demo/catch-up");
    expect(status).toBe(200);
    expect(body).toMatchObject({ source: "facts", headline: expect.any(String) });
    expect(body.highlights.length).toBeGreaterThanOrEqual(2);
    expect((await s.get("/matches/del-kol/catch-up")).body.code).toBe("not_started");
    expect((await s.get("/matches/nope/catch-up")).status).toBe(404);
  });
});

describe("predictions", () => {
  const next = () => s.feed.nextPrediction()!;

  it("needs a login and a valid bucket", async () => {
    const { innings, over } = next();
    expect((await s.post("/matches/demo/predictions", { innings, over, bucket: "0-5" })).status).toBe(401);
    expect((await s.post("/matches/demo/predictions", { innings, over, bucket: "7" }, await s.fan())).status).toBe(400);
  });

  it("allows one prediction per fan per over, even when two arrive together", async () => {
    const token = await s.fan();
    const { innings, over } = next();
    const send = (bucket: string) => s.post("/matches/demo/predictions", { innings, over, bucket }, token);
    const both = await Promise.all([send("0-5"), send("11+")]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await send("6-10")).body.code).toBe("already_predicted");
  });

  it("locks an over once it starts, and does not open far-off overs", async () => {
    const token = await s.fan();
    const { innings, over } = next();
    await s.bowlUntil((b) => b.innings === innings && b.over === over);
    const send = (o: number) => s.post("/matches/demo/predictions", { innings, over: o, bucket: "0-5" }, token);
    expect((await send(over)).body.code).toBe("locked");
    expect((await send(1)).body.code).toBe("locked");
    expect((await send(over + 5)).body.code).toBe("too_early");
    expect((await send(21)).body.code).toBe("no_such_over");
  });

  it("gives 10 for the right bucket, 3 for the next one and 0 for the far one", async () => {
    const buckets = ["0-5", "6-10", "11+"];
    const fans = await Promise.all(buckets.map((b) => s.fan(`Fan ${b}`)));
    const { innings, over } = next();
    for (const [i, token] of fans.entries()) expect((await s.post("/matches/demo/predictions", { innings, over, bucket: buckets[i] }, token)).status).toBe(201);
    await s.bowlUntil((b) => b.innings === innings && b.over === over && b.overEnd);
    const runs = s.feed.state.innings.find((i) => i.number === innings)!.overRuns[over - 1]!;
    const right = runs <= 5 ? 0 : runs <= 10 ? 1 : 2;
    const mine = await until(async () => {
      const all = await Promise.all(fans.map((t) => s.get("/matches/demo/predictions/me", t)));
      const rows = all.map((r) => r.body.predictions[0]);
      return rows.every((p) => p.status === "scored") ? rows : null;
    });
    expect(mine.map((p) => p.points)).toEqual([0, 1, 2].map((i) => [10, 3, 0][Math.abs(i - right)]));
    expect(mine[0].runs).toBe(runs);
    const { body } = await s.get("/matches/demo/leaderboard", fans[right]);
    // A fan from an earlier test may also have 10 points by now, so find this one by name. Equal points share a rank.
    const entry = body.leaderboard.find((e: { name: string }) => e.name === `Fan ${buckets[right]}`);
    expect(entry).toMatchObject({ rank: 1, points: 10 });
    expect(body.me.points).toBe(10);
  });

  it("cancels a prediction for an over that is never bowled", async () => {
    const token = await s.fan();
    await s.bowlUntil((b) => b.matchEnd);
    const round = s.feed.state.round;
    await s.db.query(
      `INSERT INTO predictions (match_id, round, innings, over_no, user_id, bucket)
       SELECT 'demo', $1, 2, 99, id, '0-5' FROM users WHERE name = 'Asha' ORDER BY created_at DESC LIMIT 1`,
      [round],
    );
    await s.bowlUntil((b) => b.overEnd);
    await until(async () => (await s.get("/matches/demo/predictions/me", token)).body.predictions[0]?.status === "void");
  });
});

describe("chat", () => {
  it("posts, lists, and needs a login", async () => {
    const token = await s.fan("Meera");
    const res = await s.post("/matches/demo/chat", { text: "What a shot!" }, token);
    expect(res.status).toBe(201);
    expect((await s.get("/matches/demo/chat")).body.messages.at(-1)).toMatchObject({ name: "Meera", text: "What a shot!" });
    expect((await s.post("/matches/demo/chat", { text: "hi" })).status).toBe(401);
    expect((await s.post("/matches/demo/chat", { text: "   " }, token)).status).toBe(400);
  });

  it("blocks abuse with 422 and does not store it", async () => {
    const token = await s.fan();
    expect((await s.post("/matches/demo/chat", { text: "you are an idiot" }, token)).status).toBe(422);
    expect((await s.post("/matches/demo/chat", { text: "a subtle insult" }, token)).status).toBe(422);
    expect(JSON.stringify((await s.get("/matches/demo/chat")).body)).not.toMatch(/idiot|subtle/);
  });

  it("allows 5 messages in 10 seconds", async () => {
    const token = await s.fan();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await s.post("/matches/demo/chat", { text: `message ${i}` }, token)).status);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
  });
});

describe("ask", () => {
  it("answers with a string", async () => {
    const res = await s.post("/matches/demo/ask", { question: "Who is the top scorer?" });
    expect(res.status).toBe(200);
    expect(res.body.answer).toMatch(/top scorer/);
    expect((await s.post("/matches/demo/ask", {})).status).toBe(400);
  });
});

it("answers unknown addresses and broken JSON with clear errors", async () => {
  expect((await s.get("/nothing")).status).toBe(404);
  const res = await fetch(`http://localhost:${s.port}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  expect(res.status).toBe(400);
});
