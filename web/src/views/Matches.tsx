import { useCallback, useEffect, useState } from "react";
import { ThisWeek } from "../browse/ThisWeek";
import type { MatchInfo, Score } from "../../../shared/types";
import { api } from "../api";
import { day } from "../browse/parts";
import { Flag } from "../browse/Flag";
import { useSession } from "../session";

const line = (s: Score) => `${s.runs}/${s.wickets} (${s.overs})`;

export function Matches() {
  const { user } = useSession();
  const [matches, setMatches] = useState<MatchInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ matches: MatchInfo[] }>("/matches")
      .then((r) => {
        setMatches(r.matches);
        setError(null);
      })
      .catch((err: Error) => setError(err.message));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const simulate = (id: string, body: object) =>
    api(`/matches/${id}/simulate`, body)
      .then(load)
      .catch((err: Error) => setError(err.message));

  const card = (m: MatchInfo) => (
    <article className="card match" key={m.id}>
      <p className="muted small">
        {m.replay ? `Replay, ${m.replay.title}, ${day(m.replay.date)}` : m.status === "live" ? "Live now" : m.status === "complete" ? "Finished" : "Not started"}, {m.overs} overs
      </p>
      <h3>
        {m.replay && [m.home, m.away].map((t) => <Flag key={t.code} team={t.name} international />)}
        <a href={`#/${m.id}/live`}>{m.title}</a>
      </h3>
      {m.score && (
        <p>
          {m.batting} {line(m.score)}
          {m.firstInnings && <span className="muted">, chasing {m.firstInnings.runs + 1}</span>}
        </p>
      )}
      {m.result && <p>{m.result}</p>}
      {user?.role === "admin" && m.status !== "complete" && (
        <div className="chips">
          {!m.loop && (
            <button className="chip" onClick={() => simulate(m.id, { action: m.status === "live" ? "stop" : "start" })}>
              {m.status === "live" ? "Stop match" : "Start match"}
            </button>
          )}
          {m.status === "live" && (
            <button className="chip" onClick={() => simulate(m.id, { balls: 6 })}>
              Bowl 6 balls now
            </button>
          )}
        </div>
      )}
    </article>
  );

  return (
    <main className="page narrow browse">
      <h1>Matches</h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <h2 className="group-title">Play along on Krikbuzz</h2>
      <p className="muted small">These matches are simulated, so there is always a ball to predict.</p>
      {!matches && !error && <span className="skeleton wide" aria-label="Loading" />}
      {matches?.filter((m) => !m.replay).map(card)}
      {matches?.some((m) => m.replay) && (
        <>
          <h2 className="group-title">Watch India's big matches again</h2>
          <p className="muted small">
            Real matches from the past, replayed ball by ball. These are not live. Data from <a href="https://cricsheet.org">Cricsheet</a>.
          </p>
          {matches.filter((m) => m.replay).map(card)}
        </>
      )}
      <ThisWeek />
    </main>
  );
}
