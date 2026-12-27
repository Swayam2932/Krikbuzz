import { currentInnings, formatOvers, runRate, type InningsState } from "../../shared/scoring";
import type { Ball } from "../../shared/types";
import { day } from "./browse/parts";
import { ballMark, clock } from "./format";
import type { Feed } from "./useFeed";

export function BallMark({ ball }: { ball: Ball }) {
  const { text, kind } = ballMark(ball);
  return <span className={`mark mark-${kind}`}>{text}</span>;
}

const CONNECTION = {
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
  offline: "Offline",
  missing: "",
} as const;

/** Styled after the hand-turned boards at old grounds: white numbers on dark green plates. */
export function Scoreboard({ feed }: { feed: Feed }) {
  const { match, state, connection } = feed;
  const inn = currentInnings(state);
  if (!match)
    return (
      <div className="board" aria-busy="true">
        {connection === "connecting" ? (
          <div className="board-loading">
            <span className="skeleton wide" />
            <span className="skeleton tall" />
            <span className="skeleton" />
          </div>
        ) : (
          <p className="board-note" role="status">
            {connection === "offline" ? "You are offline and no scorecard is saved on this device yet." : "Can't reach the server. Trying again."}
          </p>
        )}
      </div>
    );

  const first = state.innings.length === 2 ? state.innings[0]! : null;
  const team = (code: string) => (match.home.code === code ? match.home : match.away).name;
  const thisOver = inn ? feed.balls.filter((b) => b.round === state.round && b.innings === inn.number && b.over === inn.overRuns.length) : [];
  const ballsLeft = inn ? match.overs * 6 - inn.legalBalls : 0;
  const need = inn?.target ? inn.target - inn.runs : 0;

  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-top">
        <h1>{match.title}</h1>
        <span className={`status status-${connection}`}>
          {match.status === "live" || connection !== "live" ? (match.replay && connection === "live" ? "Replay" : CONNECTION[connection]) : match.status === "complete" ? "Finished" : "Not started"}
        </span>
      </div>
      {match.replay && (
        <p className="board-first small">
          {match.replay.title}, played on {day(match.replay.date)} at {match.replay.venue}. <a href={`#/results/${match.replay.resultId}`}>Full scorecard</a>
        </p>
      )}
      {connection !== "live" && connection !== "connecting" && (
        <p className="board-note" role="status">
          {connection === "offline" ? "You are offline. " : "Connection lost. Catching up as soon as it is back. "}
          {feed.balls.length > 0 && `Showing the score at ${clock(feed.balls.at(-1)!.at)}.`}
        </p>
      )}
      {!inn ? (
        <p className="board-note">{match.status === "live" ? "Waiting for the first ball." : "This match has not started yet."}</p>
      ) : (
        <>
          {first && (
            <p className="board-first">
              {team(first.batting)} <strong>{first.runs}/{first.wickets}</strong> ({formatOvers(first.legalBalls)})
            </p>
          )}
          <div className="board-score">
            <div>
              <p className="board-team">{team(inn.batting)}</p>
              <p className="plates" aria-label={`${inn.runs} for ${inn.wickets}`}>
                {[...String(inn.runs)].map((d, i) => (
                  <span className="plate" key={`${i}-${d}`} aria-hidden="true">
                    {d}
                  </span>
                ))}
                <span className="slash" aria-hidden="true">/</span>
                <span className="plate" key={`w-${inn.wickets}`} aria-hidden="true">
                  {inn.wickets}
                </span>
              </p>
            </div>
            <dl className="board-facts">
              <div>
                <dt>Overs</dt>
                <dd>{formatOvers(inn.legalBalls)}</dd>
              </div>
              <div>
                <dt>Run rate</dt>
                <dd>{runRate(inn.runs, inn.legalBalls).toFixed(2)}</dd>
              </div>
              {inn.target && !state.complete && (
                <div>
                  <dt>Required</dt>
                  <dd>{runRate(need, ballsLeft).toFixed(2)}</dd>
                </div>
              )}
            </dl>
          </div>
          <p className="board-line">
            {state.result ??
              (inn.closed
                ? `${team(inn.bowling)} need ${inn.runs + 1} to win`
                : inn.target
                  ? `Need ${need} from ${ballsLeft} balls`
                  : `Partnership ${inn.partnership.runs} (${inn.partnership.balls})`)}
          </p>
          {!inn.closed && <Crease inn={inn} />}
          <ol className="this-over" aria-label={`Over ${inn.overRuns.length}`}>
            {thisOver.map((b) => (
              <li key={b.seq}>
                <BallMark ball={b} />
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function Crease({ inn }: { inn: InningsState }) {
  const bat = (name: string | null) => inn.batters.find((b) => b.name === name);
  const bowler = inn.bowlers.find((b) => b.name === inn.bowler);
  return (
    <div className="crease">
      <ul>
        {[inn.striker, inn.nonStriker].map((name, i) => {
          const b = bat(name);
          return (
            b && (
              <li key={b.name}>
                <span>
                  {b.name}
                  {i === 0 && <span className="strike"> on strike</span>}
                </span>
                <span>
                  <strong>{b.runs}</strong> ({b.balls})
                </span>
              </li>
            )
          );
        })}
      </ul>
      {bowler && (
        <p>
          <span>{bowler.name}</span>
          <span>
            <strong>
              {bowler.wickets}/{bowler.runs}
            </strong>{" "}
            ({formatOvers(bowler.legalBalls)})
          </span>
        </p>
      )}
    </div>
  );
}
