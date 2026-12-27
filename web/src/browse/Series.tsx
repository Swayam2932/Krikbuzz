import { useState } from "react";
import type { ArchiveMatch, Gender, SeriesDetail, SeriesInfo, SeriesKind } from "../../../shared/archive";
import { useApi } from "../useApi";
import { useDebounced } from "./useDebounced";
import { Credit, days, Filter, Head, Leaders, Load, MatchCard, Pager, plural, TeamLink, type Paged, type Source } from "./parts";

type Kind = SeriesKind | "top" | "all";
const KINDS: [Kind, string][] = [
  ["top", "Top"],
  ["all", "All"],
  ["international", "International"],
  ["league", "Leagues"],
  ["domestic", "Domestic"],
];

export function SeriesList({ gender }: { gender: Gender }) {
  const [kind, setKind] = useState<Kind>("top");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const search = useDebounced(q);
  const params = new URLSearchParams({ gender, q: search, page: String(page), ...(kind === "all" || (kind === "top" && search) ? {} : { kind }) });
  const state = useApi<Paged<SeriesInfo> & { source: Source }>(`/series?${params}`);
  return (
    <>
      <Head title="Series" section="series" gender={gender} />
      <Filter label="Kind of series" options={KINDS} value={kind} onChange={(k) => (setKind(k), setPage(1))} />
      <input type="search" aria-label="Search series" placeholder="Search by series, team or year" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
      <Load state={state}>
        {(d) => (
          <>
            {d.items.length === 0 && <p className="empty">No {gender}'s series match your search.</p>}
            <ul className="card rows links">
              {d.items.map((s) => (
                <li key={s.id}>
                  <a className="grow" href={`#/series/${s.id}`}>
                    <strong>{s.name}</strong>
                    <span className="how">
                      {days(s.start, s.end)}. {plural(s.matches, "match")}, {s.formats.join(", ")}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
            <Pager page={d.page} pages={d.pages} onPage={setPage} />
            <Credit source={d.source}>A series that is still being played shows the matches finished so far.</Credit>
          </>
        )}
      </Load>
    </>
  );
}

type Tab = "matches" | "table" | "stats";
type Detail = Omit<SeriesDetail, "scorecards"> & { series: SeriesInfo; matches: ArchiveMatch[]; source: Source };

export function SeriesPage({ id }: { id: string }) {
  const state = useApi<Detail>(`/series/${encodeURIComponent(id)}`);
  const [tab, setTab] = useState<Tab>("matches");
  return (
    <Load state={state}>
      {({ series: s, ...d }) => {
        const tabs: [Tab, string][] = [["matches", "Matches"], ...(d.tables.length ? ([["table", "Points table"]] as [Tab, string][]) : []), ["stats", "Top players"]];
        return (
          <>
            <header className="browse-head">
              <h1>{s.name}</h1>
              <p className="muted">
                {s.gender === "men" ? "Men's" : "Women's"} {s.formats.join(", ")}. {days(s.start, s.end)}. {plural(s.matches, "match")}.
              </p>
              {d.tally.map((t) => (
                <p key={t}>
                  <strong>{t}</strong>
                </p>
              ))}
            </header>
            <Filter label="Series sections" options={tabs} value={tab} onChange={setTab} />
            {tab === "matches" && d.matches.map((m) => <MatchCard key={m.id} match={m} showSeries={false} />)}
            {tab === "table" &&
              d.tables.map((t) => (
                <section className="card" key={t.name}>
                  <h2>{t.name ?? "Points table"}</h2>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Team</th>
                        <th scope="col">P</th>
                        <th scope="col">W</th>
                        <th scope="col">L</th>
                        <th scope="col">
                          <abbr title="Tied or no result">T/NR</abbr>
                        </th>
                        <th scope="col">
                          <abbr title="Net run rate">NRR</abbr>
                        </th>
                        <th scope="col">Pts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.rows.map((r) => (
                        <tr key={r.team}>
                          <th scope="row">
                            <TeamLink name={r.team} gender={s.gender} />
                          </th>
                          <td>{r.played}</td>
                          <td>{r.won}</td>
                          <td>{r.lost}</td>
                          <td>{r.other}</td>
                          <td>{(r.netRunRate > 0 ? "+" : "") + r.netRunRate.toFixed(3)}</td>
                          <td>
                            <strong>{r.points}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              ))}
            {tab === "table" && (
              <p className="muted small">Worked out from the results: 2 points for a win and 1 for a tie or no result. Bonus points and penalties are not included, and matches abandoned before the first ball or played by Afghanistan are missing from the data, so the official table can differ.</p>
            )}
            {tab === "stats" && (
              <>
                <Leaders title="Most runs" unit="Runs" rows={d.runs} />
                <Leaders title="Most wickets" unit="Wkts" rows={d.wickets} />
              </>
            )}
            <Credit source={d.source} />
          </>
        );
      }}
    </Load>
  );
}
