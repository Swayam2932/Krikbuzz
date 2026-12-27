import { useState } from "react";
import type { CatchUp as Answer } from "../../shared/types";
import { api } from "./api";

/** Sums up the match so far for a fan who has just arrived. */
export function CatchUp({ matchId }: { matchId: string }) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      setAnswer(await api<Answer>(`/matches/${encodeURIComponent(matchId)}/catch-up`));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="catch-up" aria-live="polite" aria-busy={busy}>
      {answer && (
        <article className="card summary">
          <h2>{answer.headline}</h2>
          <p className="muted small">
            Innings {answer.innings}, up to {answer.overs} overs{answer.source === "ai" && ", written by AI from the scorecard"}
          </p>
          <ul>
            {answer.highlights.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </article>
      )}
      {error && <p className="error">{error}</p>}
      <div className="chips">
        <button className="secondary" disabled={busy} onClick={load}>
          {busy ? "Reading the scorecard" : answer ? "Catch me up again" : "What did I miss?"}
        </button>
        {answer && !busy && (
          <button className="chip" onClick={() => setAnswer(null)}>
            Close
          </button>
        )}
      </div>
    </div>
  );
}
