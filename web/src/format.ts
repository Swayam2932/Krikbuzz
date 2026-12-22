import type { Ball } from "../../shared/types";

/** What goes in the small round marker for a ball. */
export function ballMark(b: Ball): { text: string; kind: "wicket" | "six" | "four" | "extra" | "runs" | "dot" } {
  if (b.wicket) return { text: "W", kind: "wicket" };
  if (b.extraType === "wide") return { text: b.runs > 1 ? `${b.runs}wd` : "wd", kind: "extra" };
  if (b.extraType === "noball") return { text: b.runs > 1 ? `${b.runs}nb` : "nb", kind: "extra" };
  if (b.extraType) return { text: `${b.runs}${b.extraType === "bye" ? "b" : "lb"}`, kind: "extra" };
  if (b.boundary) return { text: String(b.boundary), kind: b.boundary === 6 ? "six" : "four" };
  return b.runs === 0 ? { text: "0", kind: "dot" } : { text: String(b.runs), kind: "runs" };
}

export function outcomeWords(b: Ball): string {
  const runs = (n: number, word = "run") => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (b.wicket) return `OUT, ${b.wicket.kind}`;
  if (b.extraType === "wide") return b.runs === 1 ? "wide" : runs(b.runs, "wide");
  if (b.extraType === "noball") return `no-ball, ${runs(b.runs)}`;
  if (b.extraType) return runs(b.runs, b.extraType === "bye" ? "bye" : "leg-bye");
  if (b.boundary) return b.boundary === 6 ? "SIX" : "FOUR";
  return b.runs === 0 ? "no run" : runs(b.runs);
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
