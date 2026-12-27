import { useState } from "react";
import type { CareerLine, Gender, PlayerMatch, PlayerProfile, PlayerRow } from "../../../shared/archive";
import { useApi } from "../useApi";
import { useDebounced } from "./useDebounced";
import { Credit, day, Head, Load, Pager, plural, type Paged, type Source } from "./parts";

export function PlayersList({ gender }: { gender: Gender }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const search = useDebounced(q);
  const state = useApi<Paged<PlayerRow> & { source: Source }>(`/players?${new URLSearchParams({ gender, q: search, page: String(page) })}`);
  return (
    <>
      <Head title="Players" section="players" gender={gender} />
      <input type="search" aria-label="Search players" placeholder="Search by name" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
      <Load state={state}>
        {(d) => (
          <>
            {d.items.length === 0 ? (
              <p className="empty">No {gender}'s player has that name. Try the surname only.</p>
            ) : (
              <section className="card">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Player</th>
                      <th scope="col">Mat</th>
                      <th scope="col">Runs</th>
                      <th scope="col">Wkts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((p) => (
                      <tr key={p.id}>
                        <th scope="row">
                          <a href={`#/players/${p.id}`}>{p.name}</a>
                          <span className="how">{p.team}</span>
                        </th>
                        <td>{p.matches}</td>
                        <td>{p.runs}</td>
                        <td>{p.wickets}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            <Pager page={d.page} pages={d.pages} onPage={setPage} />
            <Credit source={d.source}>
              {search ? "" : "Players active in the last year, most matches first. "}Totals cover the matches in our data, all formats together.
            </Credit>
          </>
        )}
      </Load>
    </>
  );
}

const ratio = (a: number, b: number, digits = 2) => (b ? (a / b).toFixed(digits) : "–");

function Stats({ title, lines, columns }: { title: string; lines: CareerLine[]; columns: [string, string, (l: CareerLine) => string | number][] }) {
  if (!lines.length) return null;
  return (
    <section className="card">
      <h2>{title}</h2>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${title} figures`}>
        <table>
          <thead>
            <tr>
              <th scope="col">Format</th>
              {columns.map(([short, long]) => (
                <th scope="col" key={short}>
                  <abbr title={long}>{short}</abbr>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.format}>
                <th scope="row">{l.format}</th>
                {columns.map(([short, , value]) => (
                  <td key={short}>{value(l)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Linked = PlayerMatch & { linked: boolean };

export function PlayerPage({ id }: { id: string }) {
  const state = useApi<{ player: Omit<PlayerProfile, "recent"> & { recent: Linked[] }; careerMatches: number; source: Source }>(`/players/${encodeURIComponent(id)}`);
  return (
    <Load state={state}>
      {({ player: p, source }) => (
        <>
          <header className="browse-head">
            <h1>{p.fullName}</h1>
            <p className="muted">
              {p.fullName !== p.name && `${p.name} on scorecards. `}Last played {day(p.lastPlayed)}.
            </p>
            <p className="small">{p.teams.slice(0, 8).join(", ")}</p>
          </header>
          <Stats
            title="Batting"
            lines={p.career.filter((l) => l.matches > 0)}
            columns={[
              ["Mat", "Matches", (l) => l.matches],
              ["Inn", "Innings", (l) => l.innings],
              ["Runs", "Runs", (l) => l.runs],
              ["HS", "Highest score", (l) => (l.innings ? `${l.high}${l.highNotOut ? "*" : ""}` : "–")],
              ["Avg", "Batting average", (l) => ratio(l.runs, l.innings - l.notOuts)],
              ["SR", "Strike rate", (l) => ratio(l.runs * 100, l.faced, 1)],
              ["100", "Hundreds", (l) => l.hundreds],
              ["50", "Fifties", (l) => l.fifties],
              ["4s", "Fours", (l) => l.fours],
              ["6s", "Sixes", (l) => l.sixes],
              ["Ct", "Catches", (l) => l.catches],
            ]}
          />
          <Stats
            title="Bowling"
            lines={p.career.filter((l) => l.balls > 0)}
            columns={[
              ["Mat", "Matches", (l) => l.matches],
              ["Balls", "Balls", (l) => l.balls],
              ["Runs", "Runs conceded", (l) => l.conceded],
              ["Wkts", "Wickets", (l) => l.wickets],
              ["Best", "Best bowling in an innings", (l) => (l.best ? l.best.join("/") : "–")],
              ["Avg", "Bowling average", (l) => ratio(l.conceded, l.wickets)],
              ["Econ", "Runs per over", (l) => ratio(l.conceded * 6, l.balls)],
              ["SR", "Balls per wicket", (l) => ratio(l.balls, l.wickets, 1)],
              ["5w", "Five wickets in an innings", (l) => l.fiveFors],
            ]}
          />
          <section className="card">
            <h2>Last {plural(p.recent.length, "match")}</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">Match</th>
                  <th scope="col">Batting</th>
                  <th scope="col">Bowling</th>
                </tr>
              </thead>
              <tbody>
                {p.recent.map((m) => (
                  <tr key={m.matchId}>
                    <th scope="row">
                      {m.linked ? <a href={`#/results/${m.matchId}`}>v {m.against}</a> : `v ${m.against}`}
                      <span className="how">
                        {m.format}, {day(m.date)}
                      </span>
                    </th>
                    <td>{m.bat ?? "–"}</td>
                    <td>{m.bowl ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Credit source={source}>
            These figures count only the matches Cricsheet has ball by ball, so older careers can be lower than the official totals. T20 means league and domestic games, and includes the IPL or WPL row.
          </Credit>
        </>
      )}
    </Load>
  );
}
