import { useState } from "react";
import { FORMATS, type ArchiveInnings, type ArchiveMatch, type ArchiveScorecard, type Format, type Gender, type RecentMatch } from "../../../shared/archive";
import { formatOvers, runRate, strikeRate } from "../../../shared/scoring";
import { useApi } from "../useApi";
import { useDebounced } from "./useDebounced";
import { Credit, day, Filter, Head, Load, MatchCard, Pager, PlayerLink, TeamLink, type Paged, type Source } from "./parts";

export function ResultsList({ gender }: { gender: Gender }) {
  const [format, setFormat] = useState<Format | "all">("all");
  const [top, setTop] = useState(true);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const search = useDebounced(q);
  const params = new URLSearchParams({ gender, q: search, page: String(page), ...(format === "all" ? {} : { format }), ...(top && !search ? { top: "1" } : {}) });
  const state = useApi<Paged<ArchiveMatch | RecentMatch> & { source: Source }>(`/results?${params}`);
  return (
    <>
      <Head title="Results" section="results" gender={gender} />
      <input type="search" aria-label="Search results" placeholder="Search by team, series or ground" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
      <Filter label="Format" options={[["all", "All"], ...FORMATS.map((f): [Format, string] => [f, f])]} value={format} onChange={(f) => (setFormat(f), setPage(1))} />
      <label className="check">
        <input type="checkbox" checked={top} onChange={(e) => (setTop(e.target.checked), setPage(1))} />
        Only big teams and leagues
      </label>
      <Load state={state}>
        {(d) => (
          <>
            {d.items.length === 0 && <p className="empty">No {gender}'s results found.</p>}
            {d.items.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
            <Pager page={d.page} pages={d.pages} onPage={setPage} />
            <Credit source={d.source}>Newer results are read from Wikipedia every 30 minutes and have no scorecard here yet.</Credit>
          </>
        )}
      </Load>
    </>
  );
}

export function ResultPage({ id }: { id: string }) {
  const state = useApi<{ match: ArchiveScorecard; source: Source }>(`/results/${encodeURIComponent(id)}`);
  return (
    <Load state={state}>
      {({ match: m, source }) => (
        <>
          <header className="browse-head">
            <p className="muted small">
              <a href={`#/series/${m.seriesId}`}>{m.series}</a>, {m.label}, {day(m.date)}
            </p>
            <h1>
              <TeamLink name={m.teams[0]} gender={m.gender} /> v <TeamLink name={m.teams[1]} gender={m.gender} />
            </h1>
            <p>
              <strong>{m.result}</strong>
            </p>
            <p className="muted small">
              {m.venue}. {m.toss && `${m.toss} first. `}
              {m.playerOfMatch.length > 0 && `Player of the match: ${m.playerOfMatch.join(", ")}.`}
            </p>
          </header>
          {m.innings.length === 0 && <p className="empty">No ball was bowled in this match.</p>}
          {m.innings.map((inn, i) => (
            <InningsCard key={i} inn={inn} />
          ))}
          <Credit source={source} />
        </>
      )}
    </Load>
  );
}

function InningsCard({ inn }: { inn: ArchiveInnings }) {
  return (
    <article className="card">
      <div className="row-between">
        <h2>{inn.team}</h2>
        <p className="figure">
          {inn.runs}
          {inn.wickets < 10 && `/${inn.wickets}`}
          {inn.declared && "d"} <span className="muted">({inn.overs})</span>
        </p>
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Batting</th>
            <th scope="col">R</th>
            <th scope="col">B</th>
            <th scope="col">4s</th>
            <th scope="col">6s</th>
            <th scope="col">SR</th>
          </tr>
        </thead>
        <tbody>
          {inn.batting.map((b) => (
            <tr key={b.name}>
              <th scope="row">
                <PlayerLink id={b.id} name={b.name} />
                <span className="how">{b.out ?? "not out"}</span>
              </th>
              <td>
                <strong>{b.runs}</strong>
              </td>
              <td>{b.balls}</td>
              <td>{b.fours}</td>
              <td>{b.sixes}</td>
              <td>{strikeRate(b.runs, b.balls).toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small">Extras {inn.extras}</p>
      {inn.didNotBat.length > 0 && (
        <p className="small">
          Did not bat{" "}
          {inn.didNotBat.map((p, i) => (
            <span key={p.name}>
              {i > 0 && ", "}
              <PlayerLink id={p.id} name={p.name} />
            </span>
          ))}
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th scope="col">Bowling</th>
            <th scope="col">O</th>
            <th scope="col">M</th>
            <th scope="col">R</th>
            <th scope="col">W</th>
            <th scope="col">Econ</th>
          </tr>
        </thead>
        <tbody>
          {inn.bowling.map((b) => (
            <tr key={b.name}>
              <th scope="row">
                <PlayerLink id={b.id} name={b.name} />
              </th>
              <td>{formatOvers(b.balls)}</td>
              <td>{b.maidens}</td>
              <td>{b.runs}</td>
              <td>
                <strong>{b.wickets}</strong>
              </td>
              <td>{runRate(b.runs, b.balls).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}
