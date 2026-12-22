/**
 * Connects many fans to a running server and checks the two realtime promises:
 * every ball reaches every fan within a second, and a fan who drops out misses nothing.
 *
 *   npm run loadtest -- https://your-app.onrender.com 50 30
 */
import { WebSocket } from "ws";
import type { ServerMessage } from "../shared/types";

const [base = "http://localhost:3000", fansArg = "50", secondsArg = "30"] = process.argv.slice(2);
const FANS = Number(fansArg);
const SECONDS = Number(secondsArg);
const wsBase = base.replace(/^http/, "ws");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The server's clock minus ours, taken from the fastest of a few requests, so latency is real. */
async function clockOffset() {
  let best = { trip: Infinity, offset: 0 };
  for (let i = 0; i < 5; i++) {
    const sent = Date.now();
    const { now } = (await (await fetch(`${base}/api/status`)).json()) as { now: number };
    const trip = Date.now() - sent;
    if (trip < best.trip) best = { trip, offset: now - (sent + trip / 2) };
  }
  return best.offset;
}

function fan(since: number) {
  const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${since}`);
  const got: { seq: number; sentAt: number; at: number }[] = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as ServerMessage;
    if (m.type === "ball") got.push({ seq: m.seq, sentAt: Date.parse(m.at), at: Date.now() });
  });
  return { ws, got, open: new Promise((done, fail) => ws.once("open", done).once("error", fail)) };
}

const offset = await clockOffset();
const { matches } = (await (await fetch(`${base}/api/matches`)).json()) as { matches: { id: string; lastSeq: number }[] };
const start = matches.find((m) => m.id === "demo")!.lastSeq;

const fans = Array.from({ length: FANS }, () => fan(start));
await Promise.all(fans.map((f) => f.open));
console.log(`${FANS} fans connected to ${base}. Watching for ${SECONDS} seconds.`);
const connectedAt = Date.now();

await sleep((SECONDS * 1000) / 3);
const dropped = fans[0]!;
dropped.ws.terminate();
const last = dropped.got.at(-1)?.seq ?? start;
await sleep((SECONDS * 1000) / 3);
const back = fan(last);
await back.open;
await sleep((SECONDS * 1000) / 3);

const steady = fans.slice(1);
const end = Math.min(...steady.map((f) => f.got.at(-1)?.seq ?? start));
const inOrder = (from: number, seqs: number[]) => seqs.length > 0 && seqs.every((s, i) => s === from + i);
const complete = steady.filter((f) => inOrder(start + 1, f.got.map((g) => g.seq))).length;
const live = steady.flatMap((f) => f.got).filter((g) => g.at > connectedAt + 1000);
const latency = live.map((g) => g.at + offset - g.sentAt).sort((a, b) => a - b);
const pct = (p: number) => Math.round(latency[Math.min(latency.length - 1, Math.floor(latency.length * p))]!);
const arrivals = steady[0]!.got.filter((g) => g.at > connectedAt + 1000).map((g) => g.at);
const longestGap = Math.max(...arrivals.slice(1).map((t, i) => t - arrivals[i]!));

const checks: [string, boolean, string][] = [
  ["Every fan got every ball, in order", complete === steady.length, `${complete} of ${steady.length} fans, balls ${start + 1} to ${end}`],
  ["Every ball arrived within 1 second", pct(1) < 1000, `median ${pct(0.5)} ms, 99% ${pct(0.99)} ms, slowest ${pct(1)} ms`],
  ["A ball at least every 3 seconds", longestGap <= 3000, `longest gap ${longestGap} ms`],
  ["The fan who dropped out missed nothing", inOrder(last + 1, back.got.map((g) => g.seq)), `came back after ball ${last}, got ${back.got.length} balls`],
];
for (const [name, ok, detail] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name} (${detail})`);
for (const f of [...fans, back]) f.ws.terminate();
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
