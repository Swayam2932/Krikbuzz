import { useState } from "react";
import { FULL_MEMBERS, type Gender, type SeriesKind, type TeamListItem } from "../../../shared/archive";
import { useApi } from "../useApi";
import { Flag } from "./Flag";
import { Credit, Form, Head, Load, type Source } from "./parts";

const KINDS: [SeriesKind, string][] = [["international", "International"], ["league", "League"], ["domestic", "Domestic"]];
const FIRST = ["Indian Premier League", "Women's Premier League"];
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function TeamsList({ gender, kind }: { gender: Gender; kind: string | undefined }) {
  const state = useApi<{ teams: TeamListItem[]; source: Source }>(`/teams?gender=${gender}`);
  const [query, setQuery] = useState("");
  const shown = KINDS.find(([key]) => key === kind)?.[0] ?? "international";
  const want = plain(query).split(/\s+/).filter(Boolean);
  return (
    <>
      <Head title="Cricket teams" section="teams" gender={gender} />
      <label className="sr-only" htmlFor="team-search">
        Search teams
      </label>
      <input id="team-search" type="search" placeholder="Search teams" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
      <Load state={state}>
        {({ teams, source }) => {
          const kinds = KINDS.filter(([key]) => teams.some((t) => t.kind === key));
          const found = teams.filter((t) => want.every((w) => plain(`${t.name} ${t.competition ?? ""}`).includes(w)));
          // The team whose own name starts with the search comes first, so "ind" leads to India.
          const first = (t: TeamListItem) => (plain(t.name).startsWith(want.join(" ")) ? 0 : 1);
          if (want.length) found.sort((a, b) => first(a) - first(b));
          return (
            <>
              {want.length === 0 && (
                <nav className="chips" aria-label="Kind of team">
                  {kinds.map(([key, text]) => (
                    <a key={key} className="chip" href={`#/teams/${gender}/${key}`} aria-current={key === shown ? "page" : undefined}>
                      {text}
                    </a>
                  ))}
                </nav>
              )}
              {want.length > 0 ? found.length ? <Group title="Teams found" teams={found} /> : <p className="empty">No {gender}'s team has that name.</p> : groups(teams, shown).map(([name, list]) => <Group key={name} title={name} teams={list} />)}
              <Credit source={source}>Win figures cover the last 12 months. Letters are the latest five results, newest first. Teams that have not played for a year are left out.</Credit>
            </>
          );
        }}
      </Load>
    </>
  );
}

function groups(teams: TeamListItem[], kind: SeriesKind): [string, TeamListItem[]][] {
  const list = teams.filter((t) => t.kind === kind);
  if (kind === "international") {
    const main = FULL_MEMBERS.flatMap((name) => list.filter((t) => t.name === name));
    return [["Test teams", main], ["More national teams", list.filter((t) => !main.includes(t))]];
  }
  const place = (name: string) => (FIRST.includes(name) ? 0 : 1);
  return [...Map.groupBy(list, (t) => t.competition ?? "Other")].sort(([a], [b]) => place(a) - place(b) || a.localeCompare(b));
}

function Group({ title, teams }: { title: string; teams: TeamListItem[] }) {
  if (!teams.length) return null;
  return (
    <section>
      <h2 className="group-title">{title}</h2>
      <ul className="team-cards">
        {teams.map((t) => (
          <li key={t.id}>
            <a className="card team-card" href={`#/teams/${t.id}`}>
              <Flag team={t.name} international={t.kind === "international"} />
              <strong className="grow">{t.name}</strong>
              <span className="chevron" aria-hidden="true" />
              <span className="team-facts">
                {t.ranks.length > 0 && <span>ICC rank: {t.ranks.map((r) => `${r.format} ${r.rank}`).join(", ")}</span>}
                <span className="muted">{t.matches ? `Won ${t.won} of ${t.matches}` : "Results not published"}</span>
              </span>
              <Form form={t.form} />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
