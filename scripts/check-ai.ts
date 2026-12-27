/** Makes one real call of each kind, to check that the AI keys work: npm run check:ai */
import { ask } from "../server/ai/ask";
import { ballFacts, isTrueOf } from "../server/ai/commentary";
import { createLlm } from "../server/ai/llm";
import { moderate } from "../server/ai/moderation";
import { summarise } from "../server/ai/summary";
import { applyBall, emptyState } from "../shared/scoring";
import { nextBall } from "../shared/simulator";
import type { Ball } from "../shared/types";

const llm = createLlm();
if (!llm.enabled) {
  console.error("No AI key found. Add GEMINI_API_KEY to .env first.");
  process.exit(1);
}
const match = { id: "demo", home: "MUM", away: "CHE", overs: 20, loop: true, running: true };
const state = emptyState();
let ball: Ball;
do applyBall(state, (ball = nextBall(state, match)));
while (!ball.inningsEnd);

const reply = (await llm.json({
  purpose: "commentary",
  system: 'You are a cricket commentator. Write one line for the ball, using only its facts. Reply with JSON only: {"text":"..."}',
  user: JSON.stringify(ballFacts(ball)),
  maxTokens: 200,
  timeoutMs: 10_000,
})) as { text?: string } | null;
console.log("Commentary:", reply?.text, reply?.text ? `(passes the checks: ${isTrueOf(reply.text, ball)})` : "(no reply)");
for (const q of ["Who top scored, and who took the most wickets?", "Who will win the next World Cup?"]) {
  const a = await ask(llm, q, { match, state, lastBall: ball, balls: [ball], previousResult: null });
  console.log(`Ask: ${q}\n  ${a.answer} (understood by ${a.understoodBy})`);
}
for (const t of ["What a catch!", "tu bilkul bekaar aadmi hai, nikal yahan se"]) {
  const v = await moderate(llm, t);
  console.log(`Chat: "${t}" -> ${v.allowed ? "allowed" : "blocked"} by ${v.by}`);
}
const s = await summarise(llm, state, 1);
console.log(`Summary (${s.source}): ${s.headline}\n  - ${s.highlights.join("\n  - ")}`);
console.log(llm.status());
