import { useState } from "react";
import type { Ball } from "../../../shared/types";
import { factLine } from "../../../shared/simulator";
import { CatchUp } from "../CatchUp";
import { BallMark } from "../Scoreboard";
import { outcomeWords } from "../format";
import type { Feed } from "../useFeed";
import { WicketAlerts } from "../WicketAlerts";

const PAGE = 40;

const plain = (b: Ball) => {
  // A replay does not know the shot. Only a wicket has more to say than the line above it.
  if (!b.shot) return b.wicket ? factLine(b) : null;
  const text = `${b.shot}, ${b.zone}`;
  return `${text[0]!.toUpperCase()}${text.slice(1)}.`;
};

export function Live({ feed }: { feed: Feed }) {
  const [shown, setShown] = useState(PAGE);
  if (!feed.match) return <FeedSkeleton />;
  const balls = feed.balls.slice(-shown).reverse();
  const summary = feed.summaries.at(-1);

  if (!balls.length)
    return (
      <div className="empty">
        <h2>No balls yet</h2>
        <p>{feed.match.status === "live" ? "The first ball will show up here in a few seconds." : "The ball-by-ball feed starts with the match."}</p>
        {feed.match.id !== "demo" && (
          <a className="primary" href="#/demo/live">
            Watch the live demo match
          </a>
        )}
      </div>
    );

  return (
    <>
      <div className="row-between">
        <p className="muted small">{feed.connection !== "live" ? "" : feed.viewers === 1 ? "You are the only one watching" : `${feed.viewers} watching now`}</p>
        <WicketAlerts matchId={feed.id} />
      </div>
      <CatchUp matchId={feed.id} />
      {summary && (summary.round === feed.state.round || feed.state.innings.length < 2) && (
        <article className="card summary">
          <h2>{summary.headline}</h2>
          <p className="muted small">
            {summary.round === feed.state.round ? `Innings ${summary.innings}` : `Last match, innings ${summary.innings}`}
            {summary.source === "ai" && ", written by AI from the scorecard"}
          </p>
          <ul>
            {summary.highlights.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </article>
      )}
      <ol className="feed" aria-label="Ball by ball, newest first">
        {balls.map((b) => (
          <li key={b.seq} className="entry">
            {b.overEnd && <OverEnd ball={b} feed={feed} />}
            <div className={`ball ${b.wicket ? "is-wicket" : ""}`}>
              <div className="ball-when">
                <span>
                  {b.over - 1}.{b.ball}
                </span>
                <BallMark ball={b} />
              </div>
              <div>
                <p className="ball-head">
                  {b.bowler} to {b.striker}, <strong>{outcomeWords(b)}</strong>
                </p>
                <BallText ball={b} />
              </div>
            </div>
          </li>
        ))}
      </ol>
      {feed.balls.length > shown ? (
        <button className="secondary" onClick={() => setShown(shown + PAGE)}>
          Show earlier balls
        </button>
      ) : null}
    </>
  );
}

function BallText({ ball }: { ball: Ball }) {
  const text = ball.commentary && ball.commentarySource !== "facts" ? ball.commentary : plain(ball);
  return text && <p className="ball-text">{text}</p>;
}

function OverEnd({ ball, feed }: { ball: Ball; feed: Feed }) {
  const over = feed.balls.filter((b) => b.round === ball.round && b.innings === ball.innings && b.over === ball.over);
  const runs = over.reduce((n, b) => n + b.runs, 0);
  return (
    <div className="over-end">
      <span>{ball.matchEnd ? "End of match" : ball.inningsEnd ? "End of innings" : `End of over ${ball.over}`}</span>
      <span>
        {runs} {runs === 1 ? "run" : "runs"}
      </span>
      <strong>
        {ball.batting} {ball.score.runs}/{ball.score.wickets}
      </strong>
    </div>
  );
}

function FeedSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the feed">
      {[1, 2, 3, 4].map((i) => (
        <div className="ball" key={i}>
          <span className="skeleton dot" />
          <div>
            <span className="skeleton wide" />
            <span className="skeleton" />
          </div>
        </div>
      ))}
    </div>
  );
}
