import { useEffect, useState, type ReactNode } from "react";
import type { SiteSearch } from "../../../shared/archive";
import { Flag } from "../browse/Flag";
import { days, Load, MatchCard } from "../browse/parts";
import { useDebounced } from "../browse/useDebounced";
import { useApi } from "../useApi";

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Search over the whole site. The words are kept in the address, so going back returns to the same list. */
export function Search({ initial }: { initial: string }) {
  const [q, setQ] = useState(() => decode(initial));
  const search = useDebounced(q.trim());
  useEffect(() => {
    history.replaceState(null, "", search ? `#/search/${encodeURIComponent(search)}` : "#/search");
  }, [search]);
  return (
    <main className="page narrow browse">
      <h1>Search</h1>
      <input type="search" aria-label="Search the site" placeholder="Team, player, series or match" autoFocus autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
      {search.length < 2 ? <p className="muted">Type at least two letters. Try "India", "Kohli" or "IPL 2026".</p> : <Results q={search} />}
    </main>
  );
}

function Results({ q }: { q: string }) {
  const state = useApi<SiteSearch>(`/search?q=${encodeURIComponent(q)}`);
  return (
    <Load state={state}>
      {(d) => {
        if (![d.teams, d.players, d.series, d.upcoming, d.matches].some((l) => l.length)) return <p className="empty">Nothing found for "{q}". Check the spelling, or try fewer words.</p>;
        return (
          <>
            {d.similar && <p className="muted">Nothing is spelled exactly like "{q}". These are close.</p>}
            <Group title="Teams" show={d.teams.length > 0}>
              {d.teams.map((t) => (
                <li key={t.id}>
                  <Flag team={t.name} international={t.kind === "international"} />
                  <a className="grow" href={`#/teams/${t.id}`}>
                    <strong>{t.name}</strong>
                    <span className="how">{t.gender === "men" ? "Men" : "Women"}{t.competition && `, ${t.competition}`}</span>
                  </a>
                </li>
              ))}
            </Group>
            <Group title="Players" show={d.players.length > 0}>
              {d.players.map((p) => (
                <li key={p.id}>
                  <a className="grow" href={`#/players/${p.id}`}>
                    <strong>{p.name}</strong>
                    <span className="how">{p.team}{p.gender === "women" && ", Women"}</span>
                  </a>
                </li>
              ))}
            </Group>
            <Group title="Series" show={d.series.length > 0}>
              {d.series.map((s) => (
                <li key={s.id}>
                  <a className="grow" href={`#/series/${s.id}`}>
                    <strong>{s.name}</strong>
                    <span className="how">{days(s.start, s.end)}</span>
                  </a>
                </li>
              ))}
            </Group>
            {d.upcoming.length > 0 && <h2 className="group-title">Playing now and coming up</h2>}
            {d.upcoming.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
            {d.matches.length > 0 && <h2 className="group-title">Latest matches</h2>}
            {d.matches.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
          </>
        );
      }}
    </Load>
  );
}

const Group = ({ title, show, children }: { title: string; show: boolean; children: ReactNode }) =>
  show ? (
    <section className="card">
      <h2>{title}</h2>
      <ul className="rows links">{children}</ul>
    </section>
  ) : null;
