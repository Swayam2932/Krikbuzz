import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RecentMatch } from "../shared/archive";
import { fixtureId } from "../server/wiki";
import { startOf } from "../server/zones";
import { startServer } from "./helpers";

describe("start times", () => {
  it("turns the local time at the ground into a moment, with summer time", () => {
    expect(startOf("2026-12-27", "19:00", "Sri Lanka in India", "Pune")).toEqual({ at: "2026-12-27T13:30:00.000Z", exact: true });
    expect(startOf("2026-12-30", "19:15", "Big Bash League 2026–27", "Perth Stadium, Perth").at).toBe("2026-12-30T11:15:00.000Z");
    expect(startOf("2026-12-28", "11:00", "Super Smash 2026–27", "Basin Reserve, Wellington").at).toBe("2026-12-27T22:00:00.000Z");
    expect(startOf("2027-07-01", "11:00", "India in England", "Lord's, London").at).toBe("2027-07-01T10:00:00.000Z");
    expect(startOf("2027-07-01", "2:30 pm", "Pakistan in Afghanistan", "Sharjah").at).toBe("2027-07-01T10:30:00.000Z");
  });
  it("takes the earliest possible moment when the time or the place is not known", () => {
    expect(startOf("2027-01-03", "", "England in South Africa", "Cape Town")).toEqual({ at: "2027-01-02T22:00:00.000Z", exact: false });
    expect(startOf("2027-01-03", "14:00", "Asia Cup", "")).toEqual({ at: "2027-01-02T10:00:00.000Z", exact: false });
  });
});

describe("who will win", () => {
  let app: Awaited<ReturnType<typeof startServer>>;
  const inHours = (h: number) => ({ at: new Date(Date.now() + h * 3_600_000).toISOString(), exact: true });
  const match = (id: string, more: Partial<RecentMatch> = {}): RecentMatch => ({
    id, seriesId: null, series: "Sri Lanka in India", kind: "international", gender: "men", format: "T20I", label: "3rd T20I", date: "2026-12-27", end: null, venue: "Pune",
    teams: ["India", "Sri Lanka"], scores: [], result: "", winner: null, status: "upcoming", scorecard: null, source: "", starts: inHours(2), ...more,
  });
  const poll = async (id: string, token?: string) => (await app.get("/polls", token)).body.polls[id];
  beforeAll(async () => void (app = await startServer()));
  afterAll(() => app.close());

  it("takes one vote per fan, which can be changed", async () => {
    app.recent.matches = [match("1")];
    const [asha, ravi] = [await app.fan(), await app.fan("Ravi")];
    expect((await app.post("/polls/1", { team: "India" })).status).toBe(401);
    expect((await app.post("/polls/1", { team: "India" }, asha)).body.poll).toEqual({ open: true, votes: [1, 0], mine: "India" });
    await app.post("/polls/1", { team: "India" }, ravi);
    expect((await app.post("/polls/1", { team: "Sri Lanka" }, asha)).body.poll).toEqual({ open: true, votes: [1, 1], mine: "Sri Lanka" });
    expect(await poll("1")).toEqual({ open: true, votes: [1, 1], mine: null });
    expect((await app.post("/polls/1", { team: "Australia" }, asha)).status).toBe(400);
    expect((await app.post("/polls/99", { team: "India" }, asha)).status).toBe(404);
  });
  it("closes at the start time, and as soon as the match is under way", async () => {
    app.recent.matches = [match("2")];
    const token = await app.fan();
    await app.post("/polls/2", { team: "India" }, token);
    for (const more of [{ starts: inHours(-0.01) }, { status: "playing" as const }, { starts: undefined }]) {
      app.recent.matches = [match("2", more)];
      const { status, body } = await app.post("/polls/2", { team: "Sri Lanka" }, token);
      expect([status, body.code]).toEqual([409, "closed"]);
      expect(await poll("2", token)).toEqual({ open: false, votes: [1, 0], mine: "India" });
    }
  });
  it("keeps votes when the match gets its number, a new date or its teams the other way round", async () => {
    const before = match("", { date: "2026-12-30" });
    before.id = fixtureId(before);
    app.recent.matches = [before];
    const [asha, ravi] = [await app.fan(), await app.fan("Ravi")];
    for (const token of [asha, ravi]) expect((await app.post(`/polls/${encodeURIComponent(before.id)}`, { team: "India" }, token)).status).toBe(200);
    app.recent.matches = [match("3", { date: "2026-12-30" })];
    expect(await poll("3", asha)).toMatchObject({ votes: [2, 0], mine: "India" });
    // A page opened before the change still sends the old id.
    expect((await app.post(`/polls/${encodeURIComponent(before.id)}`, { team: "Sri Lanka" }, asha)).body.poll).toMatchObject({ votes: [1, 1], mine: "Sri Lanka" });
    app.recent.matches = [match("3", { date: "2026-12-31", teams: ["Sri Lanka", "India"] })];
    expect(await poll("3", asha)).toMatchObject({ votes: [1, 1], mine: "Sri Lanka" });
  });
  it("removes a fan's votes with their account", async () => {
    app.recent.matches = [match("4")];
    const token = await app.fan();
    await app.post("/polls/4", { team: "India" }, token);
    expect((await app.post("/account/delete", { password: "password123" }, token)).status).toBe(200);
    expect(await poll("4")).toMatchObject({ votes: [0, 0] });
  });
});
