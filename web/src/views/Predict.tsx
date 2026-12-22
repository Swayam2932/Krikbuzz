import { useCallback, useEffect, useState } from "react";
import { currentInnings, nextOver } from "../../../shared/scoring";
import { BUCKETS, type Bucket, type LeaderboardEntry, type Prediction } from "../../../shared/types";
import { api, ApiError } from "../api";
import { useSession } from "../session";
import type { Feed } from "../useFeed";

export function Predict({ feed }: { feed: Feed }) {
  const { user, openLogin } = useSession();
  const [mine, setMine] = useState<Prediction[] | null>(null);
  const [sending, setSending] = useState<Bucket | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!user) return setMine(null);
    api<{ predictions: Prediction[] }>(`/matches/${feed.id}/predictions/me`)
      .then((r) => setMine(r.predictions))
      .catch(() => {});
  }, [user, feed.id]);
  useEffect(load, [load]);
  useEffect(() => feed.listen((m) => m.type === "over_result" && load()), [feed, load]);

  const { match, state } = feed;
  const next = match && nextOver(state, match.overs, match.loop);
  const inn = currentInnings(state);
  const picked = next && mine?.find((p) => p.round === next.round && p.innings === next.innings && p.over === next.over);
  const ballsLeft = inn && !inn.closed && next?.innings === inn.number ? 6 - (inn.legalBalls % 6) : null;

  async function choose(bucket: Bucket) {
    if (!user) return openLogin();
    if (!next) return;
    setSending(bucket);
    setError(null);
    try {
      const { prediction } = await api<{ prediction: Prediction }>(`/matches/${feed.id}/predictions`, { innings: next.innings, over: next.over, bucket });
      setMine((list) => [prediction, ...(list ?? [])]);
    } catch (err) {
      setError((err as ApiError).message);
      load();
    } finally {
      setSending(null);
    }
  }

  return (
    <>
      <article className="card">
        {next ? (
          <>
            <h2>
              How many runs in over {next.over}
              {inn && next.innings !== inn.number ? " of the next innings" : ""}?
            </h2>
            <p className="muted">
              {ballsLeft !== null
                ? `Locks in ${ballsLeft} ${ballsLeft === 1 ? "ball" : "balls"}, when the over starts.`
                : "Locks when the over starts."}
            </p>
            <div className="buckets" role="group" aria-label={`Runs in over ${next.over}`}>
              {BUCKETS.map((b) => (
                <button key={b} className="bucket" aria-pressed={picked?.bucket === b} disabled={Boolean(picked) || sending !== null} onClick={() => choose(b)}>
                  {b}
                  <span>runs</span>
                </button>
              ))}
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <p className="muted small">
              {picked ? "Your prediction is in. The next over opens when this one starts." : "10 points for the right range, 3 for the one next to it."}
            </p>
          </>
        ) : (
          <>
            <h2>No over to predict</h2>
            <p className="muted">{match?.status === "complete" ? "This match is over." : "The next over opens soon."}</p>
          </>
        )}
      </article>
      {mine && mine.length > 0 && (
        <article className="card">
          <h2>Your predictions</h2>
          <ul className="rows">
            {mine.slice(0, 6).map((p) => (
              <li key={`${p.round}-${p.innings}-${p.over}`}>
                <span>
                  Over {p.over}, innings {p.innings}
                </span>
                <span className="muted">
                  {p.bucket}
                  {p.runs !== null && `, was ${p.runs}`}
                </span>
                <strong>{p.status === "open" ? "Waiting" : p.status === "void" ? "Not bowled" : `+${p.points}`}</strong>
              </li>
            ))}
          </ul>
        </article>
      )}
      <Leaderboard feed={feed} />
    </>
  );
}

function Leaderboard({ feed }: { feed: Feed }) {
  const { user } = useSession();
  const [scope, setScope] = useState<"round" | "all">("round");
  const [data, setData] = useState<{ leaderboard: LeaderboardEntry[]; me: LeaderboardEntry | null } | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    api<{ leaderboard: LeaderboardEntry[]; me: LeaderboardEntry | null }>(`/matches/${feed.id}/leaderboard?scope=${scope}`)
      .then((r) => {
        setData(r);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [feed.id, scope, user?.id]);
  useEffect(load, [load]);
  // The live message already holds this match's table, so only the other view asks the server again.
  useEffect(
    () =>
      feed.listen((m) => {
        if (m.type !== "leaderboard") return;
        if (scope === "round") setData((d) => ({ leaderboard: m.entries, me: m.entries.find((e) => e.userId === user?.id) ?? d?.me ?? null }));
        else load();
      }),
    [feed, scope, load, user?.id],
  );

  const rows = data?.leaderboard.slice(0, 10) ?? [];
  const mineBelow = data?.me && !rows.some((r) => r.userId === data.me!.userId) ? data.me : null;
  return (
    <article className="card">
      <div className="row-between">
        <h2>Leaderboard</h2>
        <div className="toggle" role="group" aria-label="Leaderboard period">
          <button aria-pressed={scope === "round"} onClick={() => setScope("round")}>
            This match
          </button>
          <button aria-pressed={scope === "all"} onClick={() => setScope("all")}>
            All matches
          </button>
        </div>
      </div>
      {failed && !data ? (
        <p className="error">
          The leaderboard did not load.{" "}
          <button className="link" onClick={load}>
            Try again
          </button>
        </p>
      ) : !data ? (
        <span className="skeleton wide" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <p className="muted">Nobody has predicted an over yet. Be the first.</p>
      ) : (
        <ol className="rows">
          {[...rows, ...(mineBelow ? [mineBelow] : [])].map((r) => (
            <li key={r.userId} className={r.userId === user?.id ? "is-me" : ""}>
              <span className="rank">{r.rank}</span>
              <span className="grow">{r.userId === user?.id ? `${r.name} (you)` : r.name}</span>
              <span className="muted small">{r.correct} exact</span>
              <strong>{r.points}</strong>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}
