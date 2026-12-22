import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MemoryLimiter } from "../server/bus";
import { connect, fakeLlm, range, sleep, startServer, until } from "./helpers";

let s: Awaited<ReturnType<typeof startServer>>;
let open: Awaited<ReturnType<typeof connect>>[] = [];
beforeAll(async () => {
  s = await startServer({
    llm: fakeLlm((req) => (req.purpose === "commentary" ? { lines: JSON.parse(req.user).map((b: { id: number; batter: string }) => ({ id: b.id, text: `${b.batter} faces up, eyes on the ball` })) } : null)),
  });
});
afterAll(() => s.close());
afterEach(() => {
  for (const c of open) c.ws.terminate();
  open = [];
});
const join = async (query: string) => {
  const c = await connect(s.port, query);
  open.push(c);
  return c;
};

describe("live feed", () => {
  it("sends each ball to every fan, once and in order", async () => {
    const fans = await Promise.all(range(1, 50).map(() => join(`matchId=demo&since=${s.feed.lastSeq}`)));
    const from = s.feed.lastSeq + 1;
    await s.bowl(20);
    await until(() => fans.every((f) => f.seqs().length === 20));
    for (const f of fans) expect(f.seqs()).toEqual(range(from, from + 19));
  });

  it("replays what a fan missed before any live ball", async () => {
    const first = await join(`matchId=demo&since=${s.feed.lastSeq}`);
    await s.bowl(3);
    await until(() => first.seqs().length === 3);
    const last = first.seqs().at(-1)!;
    first.ws.terminate();
    await s.bowl(7);
    const back = await join(`matchId=demo&since=${last}`);
    await s.bowl(2);
    await until(() => back.seqs().length === 9);
    expect(back.seqs()).toEqual(range(last + 1, last + 9));
  });

  it("loses nothing when balls are bowled while a very old fan is catching up", async () => {
    while (s.feed.firstSeq < 20) await s.bowl(50);
    const since = 5; // older than the balls held in memory, so this reads the database
    const joining = join(`matchId=demo&since=${since}`);
    await s.bowl(10);
    const fan = await joining;
    await s.bowl(5);
    const last = s.feed.lastSeq;
    await until(() => fan.seqs().at(-1) === last);
    expect(fan.seqs()).toEqual(range(since + 1, last));
    expect(fan.messages[0]).toMatchObject({ type: "hello", truncated: false, replayFrom: since + 1 });
  });

  it("gives a first visitor the recent balls, and a since from the future only live ones", async () => {
    const fresh = await join("matchId=demo&since=0");
    await until(() => fresh.seqs().at(-1) === s.feed.lastSeq);
    expect(fresh.seqs()).toEqual(range(s.feed.firstSeq, s.feed.lastSeq));
    const ahead = await join("matchId=demo&since=99999999");
    const [ball] = await s.bowl();
    await until(() => ahead.seqs().length === 1);
    expect(ahead.seqs()).toEqual([ball!.seq]);
  });

  it("refuses an unknown match and a bad since", async () => {
    await expect(connect(s.port, "matchId=nope&since=0")).rejects.toThrow(/404/);
    await expect(connect(s.port, "matchId=demo&since=-1")).rejects.toThrow(/400/);
  });

  it("sends AI commentary after the ball, and replays it with the ball", async () => {
    const fan = await join(`matchId=demo&since=${s.feed.lastSeq}`);
    const [ball] = await s.bowl();
    const line = await until(() => fan.messages.find((m) => m.type === "commentary" && m.ballSeq === ball!.seq), 12_000);
    expect(line).toMatchObject({ source: "live" });
    const later = await join(`matchId=demo&since=${ball!.seq - 1}`);
    await until(() => later.balls().length > 0);
    expect(later.balls()[0]!.commentary).toContain("eyes on the ball");
  });

  it("sends chat to other fans", async () => {
    const fan = await join("matchId=demo");
    await s.post("/matches/demo/chat", { text: "hello all" }, await s.fan("Zoya"));
    await until(() => fan.messages.some((m) => m.type === "chat" && m.message.text === "hello all"));
  });
});

it("carries on with the same score after a restart", async () => {
  const { MatchFeed } = await import("../server/feed");
  const again = new MatchFeed(s.db, s.feed.match);
  await again.load();
  expect(again.state).toEqual(s.feed.state);
});

it("fills a gap from the database when an instance missed a ball", async () => {
  const { MatchFeed } = await import("../server/feed");
  const behind = new MatchFeed(s.db, s.feed.match);
  await behind.load();
  const balls = await s.bowl(4);
  const seen: number[] = [];
  await behind.receive(balls[3]!, (b) => seen.push(b.seq));
  await behind.receive(balls[1]!, (b) => seen.push(b.seq));
  expect(seen).toEqual(balls.map((b) => b.seq));
});

it("keeps the demo running by itself, with a ball at least every 3 seconds", async () => {
  const live = await startServer({ intervalMs: undefined });
  try {
    const { config } = await import("../server/config");
    expect(config.ballIntervalMs).toBeLessThan(3000);
  } finally {
    await live.close();
  }
  const quick = await startServer({ intervalMs: 50 });
  try {
    const from = quick.feed.lastSeq;
    await sleep(1000);
    expect(quick.feed.lastSeq - from).toBeGreaterThan(10);
  } finally {
    await quick.close();
  }
});

it("limits with a sliding window", () => {
  const limiter = new MemoryLimiter();
  const at = (t: number) => limiter.allow("k", 2, 1000, t);
  expect([at(0), at(500), at(900), at(1001), at(1400), at(1501)]).toEqual([true, true, false, true, false, true]);
});
