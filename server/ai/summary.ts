import { formatOvers, runRate, scoreOf, strikeRate, type InningsState, type MatchState } from "../../shared/scoring";
import { plural } from "../../shared/simulator";
import { TEAMS } from "../../shared/teams";
import type { InningsSummary } from "../../shared/types";
import { cleanLine, numbersAreFrom } from "./guard";
import type { Llm } from "./llm";

const SYSTEM = `You write the summary of a cricket innings for a live score app.
From the JSON facts, write a headline (at most 12 words) and exactly 3 highlights (one sentence each, at most 25 words), each built on one different fact.
Use the team names as given, never "their opponents". Use only numbers that appear in the fact you are using, written as digits. Do not calculate, compare with other matches, or add any other detail.
Reply with JSON only: {"headline":"...","highlights":[{"fact":<fact number>,"text":"..."},{"fact":...},{"fact":...}]}`;

/** The strongest things that happened in an innings, as true sentences the model can build on. */
export function inningsFacts(inn: InningsState, state: MatchState): string[] {
  const facts: string[] = [];
  const best = [...inn.batters].sort((a, b) => b.runs - a.runs);
  for (const b of best.slice(0, 2)) {
    facts.push(
      `${b.name} made ${b.runs}${b.out ? "" : " not out"} off ${plural(b.balls, "ball")} (strike rate ${strikeRate(b.runs, b.balls)}, fours ${b.fours}, sixes ${b.sixes}).`,
    );
  }
  const bowler = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  if (bowler?.wickets)
    facts.push(`${bowler.name} took ${plural(bowler.wickets, "wicket")} for ${plural(bowler.runs, "run")} in ${formatOvers(bowler.legalBalls)} overs.`);
  const top = Math.max(...inn.overRuns);
  facts.push(`Over ${inn.overRuns.indexOf(top) + 1} was the most expensive, going for ${plural(top, "run")}.`);
  if (inn.overRuns.length > 6)
    facts.push(`${TEAMS[inn.batting]!.name} scored ${inn.overRuns.slice(0, 6).reduce((a, b) => a + b, 0)} in the first 6 overs.`);
  const s = scoreOf(inn);
  facts.push(`${TEAMS[inn.batting]!.name} finished on ${s.runs}/${s.wickets} in ${s.overs} overs at ${runRate(inn.runs, inn.legalBalls)} an over.`);
  if (state.result) facts.push(`${state.result}.`);
  return facts;
}

export async function summarise(llm: Llm, state: MatchState, innings: 1 | 2): Promise<InningsSummary> {
  const inn = state.innings.find((i) => i.number === innings)!;
  const facts = inningsFacts(inn, state);
  const team = TEAMS[inn.batting]!.name;
  const plain: InningsSummary = {
    round: state.round,
    innings,
    headline: state.result ?? `${team} finish on ${inn.runs}/${inn.wickets}`,
    highlights: facts.slice(0, 3),
    source: "facts",
  };
  const reply = (await llm.json({
    purpose: "summary",
    system: SYSTEM,
    user: JSON.stringify({ battingTeam: team, bowlingTeam: TEAMS[inn.bowling]!.name, facts: facts.map((text, i) => ({ fact: i + 1, text })) }),
    maxTokens: 500,
    timeoutMs: 12_000,
  })) as { headline?: unknown; highlights?: { fact?: unknown; text?: unknown }[] } | null;
  if (!reply || !Array.isArray(reply.highlights)) return plain;

  const headline = cleanLine(reply.headline, 110);
  const used = new Set<number>();
  const highlights: string[] = [];
  for (const h of reply.highlights) {
    const n = Number(h?.fact);
    const text = cleanLine(h?.text, 220);
    const fact = facts[n - 1];
    // Each sentence is checked against its own fact, so a number cannot move to the wrong player.
    if (!text || !fact || used.has(n) || !numbersAreFrom(text, fact)) continue;
    used.add(n);
    highlights.push(text);
  }
  if (!headline || !numbersAreFrom(headline, facts.join(" ")) || highlights.length < 3) return plain;
  return { ...plain, headline, highlights: highlights.slice(0, 3), source: "ai" };
}
