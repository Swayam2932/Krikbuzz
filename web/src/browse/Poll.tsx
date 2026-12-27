import { useState } from "react";
import type { RecentMatch, WinnerPoll } from "../../../shared/archive";
import { api, type ApiError } from "../api";
import { useSession } from "../session";
import { Flag } from "./Flag";
import { days, plural } from "./parts";

const START = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const total = (poll: WinnerPoll) => poll.votes[0] + poll.votes[1];
/** The two shares always add up to 100. */
const shares = (poll: WinnerPoll): [number, number] => {
  const first = Math.round((poll.votes[0] / total(poll)) * 100);
  return [first, 100 - first];
};

/** A match to come: the two teams side by side, and a tap on one is a vote for it. */
export function PollCard({ match: m, poll, onVoted }: { match: RecentMatch; poll: WinnerPoll | undefined; onVoted: (poll: WinnerPoll) => void }) {
  const { loginThen } = useSession();
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const starts = m.starts && new Date(m.starts.at);
  const open = Boolean(poll?.open && starts && starts.getTime() > Date.now());
  // The split stays hidden until a fan has voted, so that it does not sway them.
  const split = poll && total(poll) > 0 && (poll.mine || !open) ? shares(poll) : null;

  const vote = (team: string) =>
    loginThen(async () => {
      setSending(team);
      setError(null);
      try {
        onVoted((await api<{ poll: WinnerPoll }>(`/polls/${encodeURIComponent(m.id)}`, { team })).poll);
      } catch (err) {
        setError((err as ApiError).message);
      }
      setSending(null);
    });

  return (
    <article className="card poll">
      <p className="muted small">
        {m.label}, {days(m.date, m.end)}. {m.series}
      </p>
      <h4>{open ? "Who will win?" : poll ? "Voting has closed" : "Who will win?"}</h4>
      <div className="poll-sides" role="group" aria-label={`Who will win, ${m.teams.join(" or ")}?`}>
        {m.teams.map((team, i) => (
          <button key={team} className="poll-side" aria-pressed={poll?.mine === team} disabled={!open || sending !== null} onClick={() => vote(team)}>
            <Flag team={team} international={m.kind === "international"} large />
            <strong>{team}</strong>
            {split && <span className="poll-share">{split[i]}%</span>}
            {poll?.mine === team && <span className="poll-mine">Your vote</span>}
          </button>
        ))}
        <span className="poll-vs" aria-hidden="true">
          v
        </span>
      </div>
      {split && <Bar share={split[0]} />}
      <p className="small" role="status">
        {poll && (total(poll) === 0 ? (open ? "No votes yet. Be the first." : "Nobody voted on this one.") : `${plural(total(poll), "vote")}.`)}
        {poll?.mine && open && " Tap the other team to change yours."}
      </p>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <p className="muted small">
        {starts && (m.starts!.exact ? `${open ? "Starts" : "Was due to start"} ${START.format(starts)}. ` : open ? `Start time not announced. Voting closes ${START.format(starts)}. ` : "")}
        {m.venue}
        {m.scorecard && (
          <>
            {". "}
            <a href={m.scorecard}>Match page on ESPNcricinfo</a>
          </>
        )}
      </p>
    </article>
  );
}

const Bar = ({ share }: { share: number }) => (
  <span className="poll-bar" aria-hidden="true">
    <span style={{ width: `${share}%` }} />
  </span>
);

/** What fans had said, under a match that has started. */
export function PollResult({ match: m, poll }: { match: RecentMatch; poll: WinnerPoll }) {
  if (!total(poll)) return null;
  const split = shares(poll);
  return (
    <p className="small">
      Fan poll: {m.teams[0]} {split[0]}%, {m.teams[1]} {split[1]}% ({plural(total(poll), "vote")}).{poll.mine && ` You picked ${poll.mine}.`}
    </p>
  );
}
