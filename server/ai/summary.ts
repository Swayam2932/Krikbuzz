import { currentInnings, formatOvers, runRate, scoreOf, strikeRate, type InningsState, type MatchState } from "../../shared/scoring";
import { plural } from "../../shared/simulator";
import { TEAMS, teamName } from "../../shared/teams";
import type { CatchUp, InningsSummary } from "../../shared/types";
import { cleanLine, numbersAreFrom } from "./guard";
import { REPLAYS } from "../replays";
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
    facts.push(`${teamName(inn.batting)} scored ${inn.overRuns.slice(0, 6).reduce((a, b) => a + b, 0)} in the first 6 overs.`);
  const s = scoreOf(inn);
  facts.push(`${teamName(inn.batting)} finished on ${s.runs}/${s.wickets} in ${s.overs} overs at ${runRate(inn.runs, inn.legalBalls)} an over.`);
  if (state.result) facts.push(`${state.result}.`);
  return facts;
}

export async function summarise(llm: Llm | null, state: MatchState, innings: 1 | 2): Promise<InningsSummary> {
  const inn = state.innings.find((i) => i.number === innings)!;
  const facts = inningsFacts(inn, state);
  const team = teamName(inn.batting);
  const plain: InningsSummary = {
    round: state.round,
    innings,
    headline: state.result ?? `${team} finish on ${inn.runs}/${inn.wickets}`,
    highlights: facts.slice(0, 3),
    source: "facts",
  };
  const worded = llm && await word(llm, "summary", SYSTEM, inn, facts, 12_000);
  return worded ? { ...plain, ...worded, source: "ai" } : plain;
}

const surnames = (teams: { players: { name: string }[] }[]) => [...new Set(teams.flatMap((t) => t.players.map((p) => p.name.split(" ").at(-1)!)))];
const INVENTED = surnames(Object.values(TEAMS));
const REAL = surnames(REPLAYS.flatMap((r) => r.teams));
/** Players the text names. Real surnames such as Head and Smith are looked for only in replays. */
const names = (text: string, team: string) => (TEAMS[team] ? INVENTED : REAL).filter((n) => new RegExp(`\\b${n}\\b`).test(text));

/** Asks the model to word three of the facts. Returns null unless the headline and all three pass the checks. */
async function word(llm: Llm, purpose: "summary" | "ask", system: string, inn: InningsState, facts: string[], timeoutMs: number, allowed: (text: string) => boolean = () => true) {
  const reply = (await llm.json({
    purpose,
    system,
    user: JSON.stringify({ battingTeam: teamName(inn.batting), bowlingTeam: teamName(inn.bowling), facts: facts.map((text, i) => ({ fact: i + 1, text })) }),
    maxTokens: 500,
    timeoutMs,
  })) as { headline?: unknown; highlights?: { fact?: unknown; text?: unknown }[] } | null;
  if (!reply || !Array.isArray(reply.highlights)) return null;

  const isFrom = (text: string, fact: string) => numbersAreFrom(text, fact) && names(text, inn.batting).every((n) => fact.includes(n)) && allowed(text);
  const headline = cleanLine(reply.headline, 110);
  const used = new Set<number>();
  const highlights: string[] = [];
  for (const h of reply.highlights) {
    const n = Number(h?.fact);
    const text = cleanLine(h?.text, 220);
    const fact = facts[n - 1];
    // Each sentence is checked against its own fact, so a number cannot move to the wrong player.
    if (!text || !fact || used.has(n) || !isFrom(text, fact)) continue;
    used.add(n);
    highlights.push(text);
  }
  if (!headline || !isFrom(headline, facts.join(" ")) || highlights.length < 3) return null;
  return { headline, highlights: highlights.slice(0, 3) };
}

const CATCH_UP_SYSTEM = `You tell a cricket fan who just opened a live score app what they missed.
From the JSON facts, write a headline (at most 12 words) and 4 highlights, or 3 if there are only 3 facts (one sentence each, at most 25 words), each built on one different fact. Prefer the facts that come first.
Unless a fact gives the result, the match is still going on: never say or suggest who wins. Mention the first or second innings only in a sentence whose fact mentions it.
Use the team and player names as given. Use only numbers that appear in the fact you are using, written as digits. Do not calculate or add any other detail.
Reply with JSON only: {"headline":"...","highlights":[{"fact":<fact number>,"text":"..."},{"fact":...},{"fact":...},{"fact":...}]}`;

/** What a fan who has just arrived needs to know, most important first. Always at least three facts. */
export function catchUpFacts(state: MatchState, overs: number): string[] {
  const inn = currentInnings(state)!;
  const first = state.innings[0]!;
  const batting = teamName(inn.batting);
  const facts: string[] = [];
  if (state.result) facts.push(`${state.result}.`);
  facts.push(`${batting} ${inn.closed ? "made" : "are"} ${inn.runs}/${inn.wickets} in ${formatOvers(inn.legalBalls)} overs of the ${inn.number === 1 ? "first" : "second"} innings.`);
  if (inn.target !== null) {
    if (!inn.closed) {
      const left = overs * 6 - inn.legalBalls;
      facts.push(`${batting} need ${plural(inn.target - inn.runs, "run")} from ${plural(left, "ball")} to reach the target of ${inn.target}.`);
    }
    facts.push(`${teamName(first.batting)} made ${first.runs}/${first.wickets} in the first innings.`);
  }
  const best = state.innings.flatMap((i) => i.batters).sort((a, b) => b.runs - a.runs)[0]!;
  facts.push(`${best.name} is the top scorer of the match with ${best.runs}${best.out ? "" : " not out"} off ${plural(best.balls, "ball")}.`);
  const bowler = state.innings.flatMap((i) => i.bowlers).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0]!;
  if (bowler.wickets) facts.push(`${bowler.name} has the best bowling figures of the match, ${bowler.wickets}/${bowler.runs}.`);
  const last = inn.fallOfWickets.at(-1);
  if (last) facts.push(`The last wicket was ${last.player}, at ${last.runs}/${last.wicket} after ${last.overs} overs.`);
  if (!inn.closed) {
    facts.push(`${inn.striker} and ${inn.nonStriker} are batting and have added ${plural(inn.partnership.runs, "run")} from ${plural(inn.partnership.balls, "ball")}.`);
  }
  if (facts.length < 3) facts.push(`${teamName(first.batting)} batted first.`);
  return facts;
}

const CLAIMS_A_WIN = /\b(won|wins|winners?|victory|victorious|beat|beats|clinch\w*|triumph\w*)\b/i;
/** "Need 40 more for victory" says what a win takes, not who gets it. */
const WHAT_A_WIN_TAKES = /\b(need|require)(s|ed|ing)?\b[^.]*\b(for|to secure|to claim|to seal) (a |the )?victory\b/gi;

export async function catchUp(llm: Llm, state: MatchState, overs: number): Promise<CatchUp> {
  const inn = currentInnings(state)!;
  const facts = catchUpFacts(state, overs);
  const at = { innings: inn.number, overs: formatOvers(inn.legalBalls) };
  const worded = await word(llm, "ask", CATCH_UP_SYSTEM, inn, facts, 5000, (text) => state.complete || !CLAIMS_A_WIN.test(text.replace(WHAT_A_WIN_TAKES, "")));
  if (worded) return { ...at, ...worded, source: "ai" };
  return { ...at, headline: facts[0]!.replace(/( of the (first|second) innings)?\.$/, ""), highlights: facts.slice(1, 4), source: "facts" };
}
