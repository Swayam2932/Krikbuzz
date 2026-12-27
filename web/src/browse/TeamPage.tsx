import { useState, type ReactNode } from "react";
import { FORMATS, type ArchiveMatch, type Format, type RecentMatch, type Tally, type TeamFixture, type TeamPageData, type TeamPlayer, type TeamRecord } from "../../../shared/archive";
import { runRate, strikeRate } from "../../../shared/scoring";
import { useApi } from "../useApi";
import { Flag } from "./Flag";
import { Credit, day, days, Filter, Form, Load, MatchCard, month, Pager, PlayerLink, plural, TeamLink, type Paged, type Source } from "./parts";

const TABS = { overview: "Overview", schedule: "Schedule", results: "Results", stats: "Stats", players: "Players" } as const;
type Tab = keyof typeof TABS;
type Data = TeamPageData & { source: Source };

const percent = (t: Tally) => Math.round((t.won / t.played) * 100);
const unplayed = (d: Data) => (d.hasMatches ? `${d.team.name} has not played in the last 12 months.` : `Our match source, Cricsheet, does not publish ${d.team.name}'s matches, so there are no results or figures here. Rankings and fixtures are still shown.`);

export function TeamPage({ id, tab }: { id: string; tab: string | undefined }) {
  const state = useApi<Data>(`/teams/${encodeURIComponent(id)}`);
  const open: Tab = tab && Object.hasOwn(TABS, tab) ? (tab as Tab) : "overview";
  return (
    <Load state={state}>
      {(d) => (
        <>
          <TeamHeader data={d} />
          <nav className="team-tabs" aria-label={`${d.team.name} pages`}>
            {(Object.keys(TABS) as Tab[]).map((t) => (
              <a key={t} href={`#/teams/${d.team.id}${t === "overview" ? "" : `/${t}`}`} aria-current={t === open ? "page" : undefined}>
                {TABS[t]}
              </a>
            ))}
          </nav>
          {open === "overview" && <Overview data={d} />}
          {open === "schedule" && <Schedule data={d} />}
          {open === "results" && <Results data={d} />}
          {open === "stats" && <Stats data={d} />}
          {open === "players" && <Players data={d} />}
          <Credit source={d.source} />
        </>
      )}
    </Load>
  );
}

function TeamHeader({ data: { team: t, other } }: { data: Data }) {
  const who = t.gender === "men" ? "Men's" : "Women's";
  return (
    <header className="team-head">
      <Flag team={t.name} international={t.kind === "international"} large />
      <div className="grow">
        <h1>{t.name}</h1>
        <p className="muted">
          {who} {t.kind === "international" ? "national team" : `team, ${t.competition}`}
          {other && (
            <>
              {". "}
              <a href={`#/teams/${other.id}`}>See the {other.gender}'s team</a>
            </>
          )}
        </p>
      </div>
      {t.ranks.length > 0 && (
        <dl className="ranks" aria-label="ICC rankings">
          {t.ranks.map((r) => (
            <div key={r.format}>
              <dt>{r.format} rank</dt>
              <dd>{r.rank}</dd>
            </div>
          ))}
        </dl>
      )}
    </header>
  );
}

function Overview({ data: d }: { data: Data }) {
  const good = d.insights.filter((i) => i.good);
  const bad = d.insights.filter((i) => !i.good);
  return (
    <>
      {d.records.length === 0 && <p className="card">{unplayed(d)}</p>}
      {d.recent.length > 0 && (
        <section className="card">
          <h2>Last {d.recent.length} matches, newest first</h2>
          <ol className="recent">
            {d.recent.map((m) => (
              <li key={m.matchId}>
                <a href={m.scorecard ?? `#/results/${m.matchId}`} title={`${m.result}. ${day(m.date)}`}>
                  <Form form={[m.outcome]} />
                  <span>{m.against}</span>
                  <span className="muted small">{m.format}</span>
                </a>
              </li>
            ))}
          </ol>
        </section>
      )}
      {d.insights.length > 0 && (
        <div className="pair">
          <Insights title="Strengths" sign="+" list={good} empty="Nothing stands out as clearly better than similar teams." />
          <Insights title="Weak spots" sign="−" list={bad} empty="Nothing stands out as clearly worse than similar teams." />
        </div>
      )}
      {d.records.length > 0 && (
        <section>
          <h2 className="group-title">Last 12 months by format</h2>
          <div className="record-tiles">
            {d.records.map((r) => (
              <RecordTile key={r.format} record={r} />
            ))}
          </div>
        </section>
      )}
      <div className="pair">
        <KeyPlayers data={d} />
        <section className="card">
          <h2>Next matches</h2>
          {d.upcoming.length ? <Fixtures list={d.upcoming.slice(0, 4)} data={d} /> : <p>None are listed yet.</p>}
          {d.upcoming.length > 4 && <a href={`#/teams/${d.team.id}/schedule`}>See all {d.upcoming.length}</a>}
        </section>
      </div>
      <RankedPlayers list={d.rankedPlayers} />
    </>
  );
}

function RankedPlayers({ list }: { list: Data["rankedPlayers"] }) {
  if (!list.length) return null;
  return (
    <section className="card">
      <h2>In the ICC top 10</h2>
      <ul className="rows team-grid">
        {list.map((p) => (
          <li key={`${p.format}${p.list}${p.name}`}>
            <span className="grow">
              <PlayerLink id={p.id} name={p.name} />
              <span className="how">
                {p.format} {p.list === "allrounders" ? "all-rounders" : p.list}
              </span>
            </span>
            <strong className="figure">{p.rank}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A player inside a sentence is written {id|name}. */
const withLinks = (text: string): ReactNode[] =>
  text.split(/(\{[^}]+\})/).map((part, i) => {
    const player = /^\{(\w+)\|(.+)\}$/.exec(part);
    return player ? <PlayerLink key={i} id={player[1]!} name={player[2]!} /> : part;
  });

function Insights({ title, sign, list, empty }: { title: string; sign: string; list: Data["insights"]; empty: string }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {list.length === 0 && <p className="muted">{empty}</p>}
      <ul className="insights">
        {list.map((i) => (
          <li key={i.text}>
            <span className={i.good ? "sign is-good" : "sign is-bad"} aria-hidden="true">
              {sign}
            </span>
            <span>{withLinks(i.text)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecordTile({ record: r }: { record: TeamRecord }) {
  const other = r.played - r.won - r.lost;
  const change = r.before.played ? percent(r) - percent(r.before) : null;
  return (
    <article className="card record">
      <h3>{r.format}</h3>
      <p>
        <strong className="big">{percent(r)}%</strong> won
      </p>
      <div className="split-bar" aria-hidden="true">
        {r.won > 0 && <span className="won" style={{ flexGrow: r.won }} />}
        {other > 0 && <span style={{ flexGrow: other }} />}
        {r.lost > 0 && <span className="lost" style={{ flexGrow: r.lost }} />}
      </div>
      <p className="small">
        {r.won} won, {r.lost} lost{other > 0 && `, ${other} ${r.format === "Test" || r.format === "Multi-day" ? "drawn" : "tied or no result"}`}
      </p>
      <p className="muted small">{change === null ? "No matches the year before" : `${percent(r.before)}% the year before (${r.before.won} of ${r.before.played})`}</p>
    </article>
  );
}

const average = (runs: number, outs: number) => (outs > 0 ? (runs / outs).toFixed(1) : "–");
const line = (p: TeamPlayer, format: Format) => p.formats.find((f) => f.format === format);

function KeyPlayers({ data: d }: { data: Data }) {
  if (!d.players.length) return null;
  return (
    <section className="card">
      <h2>Key players, last 12 months</h2>
      <ul className="rows">
        {d.records.flatMap(({ format }) => {
          const lines = d.players.flatMap((p) => (line(p, format) ? [{ p, l: line(p, format)! }] : []));
          const bat = [...lines].sort((a, b) => b.l.runs - a.l.runs)[0];
          const bowl = [...lines].sort((a, b) => b.l.wickets - a.l.wickets || a.l.conceded - b.l.conceded)[0];
          return [
            bat && bat.l.runs > 0 && (
              <li key={`${format} bat`}>
                <span className="grow">
                  <PlayerLink id={bat.p.id} name={bat.p.name} />
                  <span className="how">Most {format} runs, average {average(bat.l.runs, bat.l.innings - bat.l.notOuts)}</span>
                </span>
                <strong className="figure">{bat.l.runs}</strong>
              </li>
            ),
            bowl && bowl.l.wickets > 0 && (
              <li key={`${format} bowl`}>
                <span className="grow">
                  <PlayerLink id={bowl.p.id} name={bowl.p.name} />
                  <span className="how">Most {format} wickets, average {average(bowl.l.conceded, bowl.l.wickets)}</span>
                </span>
                <strong className="figure">{bowl.l.wickets}</strong>
              </li>
            ),
          ];
        })}
      </ul>
    </section>
  );
}

function Fixtures({ list, data: { team } }: { list: TeamFixture[]; data: Data }) {
  return (
    <ul className="rows fixtures">
      {list.map((f, i) => (
        <li key={i}>
          <span className="grow">
            <strong>{f.against ? `${team.name} v ${f.against}` : f.series}</strong>
            <span className="how">
              {f.label ?? (f.against ? f.series : "Season dates")}
              {f.venue && `, ${f.venue}`}
            </span>
          </span>
          <span className="fixture-date">{f.monthOnly ? month(f.start) : days(f.start, f.end)}</span>
        </li>
      ))}
    </ul>
  );
}

function Schedule({ data: d }: { data: Data }) {
  if (!d.upcoming.length) return <p className="empty">No upcoming matches are listed for {d.team.name} yet.</p>;
  return (
    <>
      {[...Map.groupBy(d.upcoming, (f) => f.series)].map(([series, list]) => (
        <section className="card" key={series}>
          <h2>{series}</h2>
          <Fixtures list={list} data={d} />
          <p className="small">
            <a href={list[0]!.source}>Source</a>
          </p>
        </section>
      ))}
      <p className="muted small">Dates can change, so check before you travel.</p>
    </>
  );
}

function Results({ data: d }: { data: Data }) {
  const [format, setFormat] = useState<Format | "all">("all");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ team: d.team.id, page: String(page), ...(format === "all" ? {} : { format }) });
  const state = useApi<Paged<ArchiveMatch | RecentMatch>>(`/results?${params}`);
  const formats = FORMATS.filter((f) => d.records.some((r) => r.format === f));
  if (!d.hasMatches) return <p className="card">{unplayed(d)}</p>;
  return (
    <>
      {formats.length > 1 && <Filter label="Format" options={[["all", "All"], ...formats.map((f): [Format, string] => [f, f])]} value={format} onChange={(f) => (setFormat(f), setPage(1))} />}
      <Load state={state}>
        {(r) => (
          <>
            {r.items.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
            {r.items.length === 0 && <p className="empty">No results in this format.</p>}
            <Pager page={r.page} pages={r.pages} onPage={setPage} />
          </>
        )}
      </Load>
    </>
  );
}

/** The chosen format, starting with the one the team plays most. */
function useFormat(d: Data) {
  const [chosen, setChosen] = useState<Format | null>(null);
  const format = chosen ?? [...d.records].sort((a, b) => b.played - a.played)[0]?.format ?? "T20I";
  const picker = d.records.length > 1 ? <Filter label="Format" options={d.records.map((r): [Format, string] => [r.format, r.format])} value={format} onChange={setChosen} /> : null;
  return { format, picker };
}

function Stats({ data: d }: { data: Data }) {
  const { format, picker } = useFormat(d);
  const r = d.records.find((x) => x.format === format);
  if (!r) return <p className="card">{unplayed(d)}</p>;
  const meetings = d.headToHead.find((h) => h.format === format);
  const splits = ([["Batting first", r.battingFirst], ["Chasing", r.chasing], ["Tours at home", r.home], ["Tours away", r.away]] as [string, Tally][]).filter(([, t]) => t.played > 0);
  return (
    <>
      {picker}
      {splits.length > 0 && (
        <section className="card">
          <h2>Where {d.team.name} wins</h2>
          <ul className="bars">
            {splits.map(([name, t]) => (
              <li key={name}>
                <span>{name}</span>
                <Bar value={percent(t)} max={100} />
                <span>
                  <strong>{percent(t)}%</strong> <span className="muted small">{t.won} of {t.played}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Phases record={r} />
      <Totals record={r} />
      {meetings && (
        <section className="card">
          <h2>Head to head in {format}</h2>
          <table>
            <thead>
              <tr>
                <th scope="col">Opponent and latest results</th>
                <th scope="col">Played</th>
                <th scope="col">Won</th>
                <th scope="col">Lost</th>
                <th scope="col">Win %</th>
              </tr>
            </thead>
            <tbody>
              {meetings.rows.map((h) => (
                <tr key={h.opponent}>
                  <th scope="row">
                    <span className="opponent">
                      <Flag team={h.opponent} international={d.team.kind === "international"} />
                      <TeamLink name={h.opponent} gender={d.team.gender} />
                    </span>
                    <Form form={h.form} />
                  </th>
                  <td>{h.played}</td>
                  <td>{h.won}</td>
                  <td>{h.lost}</td>
                  <td>
                    <strong>{percent(h)}%</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">Counts the matches Cricsheet holds, from {day(meetings.since)}. Older matches and a few it does not have are missing, so this can differ from official records.</p>
        </section>
      )}
    </>
  );
}

const Bar = ({ value, max, mark }: { value: number; max: number; mark?: number }) => (
  <span className="bar" aria-hidden="true">
    <span className="bar-fill" style={{ width: `${(value / max) * 100}%` }} />
    {mark !== undefined && <span className="bar-mark" style={{ left: `${(mark / max) * 100}%` }} />}
  </span>
);

const gap = (value: number, average: number, more: string, less: string) => {
  // From the rounded figures, so the difference matches what is on screen.
  const by = Math.abs(Number(value.toFixed(1)) - Number(average.toFixed(1)));
  return by < 0.05 ? "same as average" : `${by.toFixed(1)} ${value > average ? more : less}`;
};

function Phases({ record: r }: { record: TeamRecord }) {
  if (!r.phases.length) return null;
  const max = Math.max(...r.phases.flatMap((p) => [p.scored, p.conceded, p.average])) * 1.05;
  return (
    <section className="card">
      <div>
        <h2>Runs per over, by stage of the innings</h2>
        <p className="muted small">
          <span className="key-mark" aria-hidden="true" /> The line marks the average for {r.peers === "full members" ? "matches between full members" : r.peers}. Rain-shortened matches are left out.
        </p>
      </div>
      {r.phases.map((p) => (
        <div key={p.name}>
          <h3>
            {p.name} <span className="muted small">overs {p.overs}, average {p.average.toFixed(1)}</span>
          </h3>
          <ul className="bars">
            <li>
              <span>Scores</span>
              <Bar value={p.scored} max={max} mark={p.average} />
              <span>
                <strong>{p.scored.toFixed(1)}</strong> <span className="muted small">{gap(p.scored, p.average, "faster", "slower")}</span>
              </span>
            </li>
            <li>
              <span>Concedes</span>
              <Bar value={p.conceded} max={max} mark={p.average} />
              <span>
                <strong>{p.conceded.toFixed(1)}</strong> <span className="muted small">{gap(p.conceded, p.average, "more", "fewer")}</span>
              </span>
            </li>
          </ul>
        </div>
      ))}
    </section>
  );
}

function Totals({ record: r }: { record: TeamRecord }) {
  const total = (t: NonNullable<TeamRecord["highest"]>) => (
    <a href={`#/results/${t.matchId}`}>
      {t.runs}
      {t.wickets < 10 && `/${t.wickets}`}
    </a>
  );
  const rows: [string, ReactNode, string][] = [];
  if (r.firstTotal) rows.push(["Average total batting first", r.firstTotal.team, `similar teams average ${r.firstTotal.average}`]);
  if (r.perWicket) {
    rows.push(["Runs scored per wicket lost", r.perWicket.scored, `similar teams average ${r.perWicket.average}`]);
    rows.push(["Runs given per wicket taken", r.perWicket.conceded, "lower is better"]);
  }
  if (r.highest) rows.push(["Highest total", total(r.highest), `v ${r.highest.against}`]);
  if (r.lowest) rows.push(["Lowest all-out total", total(r.lowest), `v ${r.lowest.against}`]);
  if (!rows.length) return null;
  return (
    <section className="card">
      <h2>Batting and bowling totals</h2>
      <ul className="rows">
        {rows.map(([name, value, note]) => (
          <li key={name}>
            <span className="grow">
              {name}
              <span className="how">{note}</span>
            </span>
            <strong className="figure">{value}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Column = [string, (l: TeamPlayer["formats"][number]) => ReactNode];
const RUNS: Column[] = [
  ["Runs", (l) => <strong>{l.runs}</strong>],
  ["Avg", (l) => (l.innings ? average(l.runs, l.innings - l.notOuts) : "–")],
  ["SR", (l) => (l.faced ? strikeRate(l.runs, l.faced).toFixed(0) : "–")],
];
const WICKETS: Column[] = [
  ["Wkts", (l) => <strong>{l.wickets}</strong>],
  ["Avg", (l) => average(l.conceded, l.wickets)],
  ["Econ", (l) => (l.balls ? runRate(l.conceded, l.balls).toFixed(1) : "–")],
];
const ROLES: [TeamPlayer["role"], string, Column[]][] = [
  ["Batter", "Batters", RUNS],
  ["All-rounder", "All-rounders", [RUNS[0]!, RUNS[2]!, WICKETS[0]!, WICKETS[2]!]],
  ["Wicket-keeper", "Wicket-keepers", RUNS],
  ["Bowler", "Bowlers", WICKETS],
];

function Players({ data: d }: { data: Data }) {
  const { format, picker } = useFormat(d);
  if (!d.players.length)
    return (
      <>
        <p className="card">{unplayed(d)}</p>
        <RankedPlayers list={d.rankedPlayers} />
      </>
    );
  return (
    <>
      {picker}
      {ROLES.map(([role, title, columns]) => {
        const list = d.players.flatMap((p) => (p.role === role && line(p, format) ? [{ p, l: line(p, format)! }] : []));
        list.sort((a, b) => (role === "Bowler" ? b.l.wickets - a.l.wickets : b.l.runs + b.l.wickets * 20 - a.l.runs - a.l.wickets * 20) || b.l.matches - a.l.matches);
        if (!list.length) return null;
        return (
          <section className="card" key={role}>
            <h2>{title}</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">Player</th>
                  <th scope="col">Mat</th>
                  {columns.map(([name]) => (
                    <th scope="col" key={name}>
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map(({ p, l }) => (
                  <tr key={p.id}>
                    <th scope="row">
                      <PlayerLink id={p.id} name={p.name} />
                    </th>
                    <td>{l.matches}</td>
                    {columns.map(([name, value]) => (
                      <td key={name}>{value(l)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
      <p className="muted small">
        Everyone who played {format} for {d.team.name} since {day(d.since)}, {plural(d.players.filter((p) => line(p, format)).length, "player")} in all. Roles are worked out from what each player did in that time, so a few may differ from the team's own list.
      </p>
    </>
  );
}
