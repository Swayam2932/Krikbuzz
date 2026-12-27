import { useEffect, useState } from "react";
import { FULL_MEMBERS, type RecentMatch, type RecentPage, type WinnerPoll } from "../../../shared/archive";
import { api } from "../api";
import { initials, searchOrNear, searchWords, teamWords } from "../../../shared/search";
import { useApi } from "../useApi";
import { useSession } from "../session";
import { day, Filter, Load, MatchCard } from "./parts";
import { PollCard, PollResult } from "./Poll";

type When = "recent" | "upcoming";
type Kind = "top" | "all" | "international" | "league" | "domestic" | "women";
const KINDS: [Kind, string][] = [["top", "Top"], ["all", "All"], ["international", "International"], ["league", "Leagues"], ["domestic", "Domestic"], ["women", "Women"]];
const ORDER = { international: 0, league: 1, domestic: 2 };
const REFRESH_MS = 5 * 60_000;
const POLL_REFRESH_MS = 20_000;

const isTop = (m: RecentMatch) => m.kind === "league" || (m.kind === "international" && m.teams.every((t) => FULL_MEMBERS.includes(t)));
const fits = (m: RecentMatch, kind: Kind) => (kind === "all" ? true : kind === "top" ? isTop(m) : kind === "women" ? m.gender === "women" : m.kind === kind);

const wordsOf = (m: RecentMatch) => [...searchWords(...m.teams, m.series, m.label, m.venue, m.format, m.gender), initials(m.series), ...m.teams.flatMap(teamWords)];

/** Real matches from the last seven days and the next seven, grouped by day. */
export function ThisWeek() {
  const state = useApi<RecentPage>("/recent");
  const [when, setWhen] = useState<When>("recent");
  const [kind, setKind] = useState<Kind>("top");
  const [q, setQ] = useState("");
  const { retry } = state;
  const { polls, setPoll } = usePolls();
  useEffect(() => {
    const t = setInterval(retry, REFRESH_MS);
    return () => clearInterval(t);
  }, [retry]);
  return (
    <section className="stack this-week" aria-labelledby="this-week">
      <h2 id="this-week" className="group-title">
        Real matches this week
      </h2>
      <Filter label="When" options={[["recent", "Recent"], ["upcoming", "Upcoming, vote now"]]} value={when} onChange={setWhen} />
      <input type="search" aria-label="Search this week's matches" placeholder="Search by team, series or ground" value={q} onChange={(e) => setQ(e.target.value)} />
      <Filter label="Kind of match" options={KINDS} value={kind} onChange={setKind} />
      <Load state={state}>
        {(d) => {
          // A search looks at every match, whatever kind is chosen.
          const list = q.trim() ? searchOrNear(d[when], q, wordsOf) : d[when].filter((m) => fits(m, kind));
          const dayOf = (m: RecentMatch) => (m.status === "playing" ? d.today : m.date);
          const days = [...Map.groupBy(list, dayOf)].sort(([a], [b]) => (when === "recent" ? b.localeCompare(a) : a.localeCompare(b)));
          return (
            <>
              {days.length === 0 && <p className="empty">{q.trim() ? `No ${when} matches fit "${q.trim()}".` : "No matches found. Try another filter."}</p>}
              {days.map(([date, matches]) => (
                <section className="stack" key={date}>
                  <h3>{dayName(date, d.today)}</h3>
                  {matches
                    .sort((a, b) => Number(b.status === "playing") - Number(a.status === "playing") || Number(isTop(b)) - Number(isTop(a)) || ORDER[a.kind] - ORDER[b.kind])
                    .map((m) => {
                      const poll = polls[m.id];
                      if (when === "upcoming") return <PollCard key={m.id} match={m} poll={poll} onVoted={(p) => setPoll(m.id, p)} />;
                      return (
                        <MatchCard key={m.id} match={m}>
                          {poll && <PollResult match={m} poll={poll} />}
                        </MatchCard>
                      );
                    })}
                </section>
              ))}
              <p className="muted small credit">
                {d.checkedAt ? `Results checked at ${new Date(d.checkedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}. ` : "Showing saved results until the next check. "}
                They update by themselves every 30 minutes from <a href="https://en.wikipedia.org/wiki/Portal:Cricket">Wikipedia</a> (
                <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA</a>) and <a href="https://cricsheet.org">Cricsheet</a>. A match appears once its score is written up there, which can take a few hours.
              </p>
            </>
          );
        }}
      </Load>
    </section>
  );
}

/** Votes on this week's matches. Loaded again when a fan logs in or out, because their own votes are in it. */
function usePolls() {
  const { user } = useSession();
  const [polls, setPolls] = useState<Record<string, WinnerPoll>>({});
  const setPoll = (id: string, poll: WinnerPoll) => setPolls((all) => ({ ...all, [id]: poll }));
  useEffect(() => {
    let current = true;
    const load = () =>
      api<{ polls: Record<string, WinnerPoll> }>("/polls")
        .then((r) => current && setPolls(r.polls))
        .catch(() => {}); // The matches still show, and the next try is soon.
    void load();
    const t = setInterval(load, POLL_REFRESH_MS);
    return () => {
      current = false;
      clearInterval(t);
    };
  }, [user?.id]);
  return { polls, setPoll };
}

function dayName(date: string, today: string) {
  const away = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  const name = away === 0 ? "Today" : away === -1 ? "Yesterday" : away === 1 ? "Tomorrow" : new Date(date).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
  return `${name}, ${day(date)}`;
}
