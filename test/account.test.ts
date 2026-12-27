import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "./helpers";

let app: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => void (app = await startServer()));
afterAll(() => app.close());

const signup = async (email: string) => (await app.post("/auth/signup", { email, password: "password123", name: "Asha" })).body.token as string;
const login = (email: string, password: string) => app.post("/auth/login", { email, password });

describe("account", () => {
  it("is only for a logged-in fan", async () => {
    expect((await app.get("/account")).status).toBe(401);
    expect((await app.post("/account/name", { name: "X" })).status).toBe(401);
  });
  it("shows the profile, points and predictions", async () => {
    const token = await signup("profile@example.com");
    const ball = await app.bowlUntil((b) => b.overEnd && b.over < 15);
    const sent = await app.post("/matches/demo/predictions", { innings: ball.innings, over: ball.over + 1, bucket: "6-10" }, token);
    expect(sent.status).toBe(201);
    const { status, body } = await app.get("/account", token);
    expect(status).toBe(200);
    expect(body.user).toMatchObject({ email: "profile@example.com", name: "Asha", role: "fan" });
    expect(body.user.password_hash).toBeUndefined();
    expect(body.stats).toEqual({ predictions: 1, exact: 0, near: 0, points: 0, messages: 0 });
    expect(body.predictions).toMatchObject([{ over: ball.over + 1, bucket: "6-10", status: "open" }]);
  });
  it("changes the name, but not to an abusive one", async () => {
    const token = await signup("name@example.com");
    expect((await app.post("/account/name", { name: "  Ravi " }, token)).body.user.name).toBe("Ravi");
    expect((await app.post("/account/name", { name: "chutiya" }, token)).status).toBe(422);
    expect((await app.get("/auth/me", token)).body.user.name).toBe("Ravi");
  });
  it("changes the password only with the current one", async () => {
    const token = await signup("pass@example.com");
    expect((await app.post("/account/password", { current: "wrong", next: "newpassword1" }, token)).status).toBe(403);
    expect((await app.post("/account/password", { current: "password123", next: "newpassword1" }, token)).status).toBe(200);
    expect((await login("pass@example.com", "password123")).status).toBe(401);
    expect((await login("pass@example.com", "newpassword1")).status).toBe(200);
  });
  it("deletes the account with its chat, and leaves other fans alone", async () => {
    const [token, other] = [await signup("gone@example.com"), await signup("stays@example.com")];
    const ball = await app.bowlUntil((b) => b.overEnd && b.over < 15);
    expect((await app.post("/matches/demo/predictions", { innings: ball.innings, over: ball.over + 1, bucket: "0-5" }, token)).status).toBe(201);
    await app.post("/matches/demo/chat", { text: "What a shot" }, token);
    await app.post("/matches/demo/chat", { text: "Great over" }, other);
    expect((await app.post("/account/delete", { password: "wrong" }, token)).status).toBe(403);
    expect((await app.post("/account/delete", { password: "password123" }, token)).status).toBe(200);
    expect((await app.get("/auth/me", token)).status).toBe(401);
    expect((await login("gone@example.com", "password123")).status).toBe(401);
    expect((await app.get("/matches/demo/chat")).body.messages.map((m: { text: string }) => m.text)).toEqual(["Great over"]);
  });
});
