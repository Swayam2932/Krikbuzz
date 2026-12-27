import type { ReactNode } from "react";
import type { ApiError } from "../api";
import type { ArchiveMatch, Gender, Leader, Outcome, RecentMatch } from "../../../shared/archive";
import { teamId } from "../../../shared/archive";

export interface Source {
  name: string;
  url: string;
  upTo: string;
}
export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pages: number;
}

const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const SHORT = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
export const day = (iso: string) => DATE.format(new Date(iso));
export const month = (iso: string) => MONTH.format(new Date(iso));
export const days = (start: string, end: string | null) =>
  !end || end === start ? day(start) : `${(start.slice(0, 4) === end.slice(0, 4) ? SHORT : DATE).format(new Date(start))} to ${day(end)}`;
export const plural = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : word.endsWith("ch") ? "es" : "s"}`;

/** Heading of a section, with the men's and women's switch. */
export function Head({ title, section, gender, children }: { title: string; section: string; gender: Gender; children?: ReactNode }) {
  return (
    <header className="browse-head">
      <h1>{title}</h1>
      <nav className="switch" aria-label="Men's or women's cricket">
        {(["men", "women"] as const).map((g) => (
          <a key={g} href={`#/${section}/${g}`} aria-current={g === gender ? "page" : undefined}>
            {g === "men" ? "Men" : "Women"}
          </a>
        ))}
      </nav>
      {children}
    </header>
  );
}

export function Filter<T extends string>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} className="chip" aria-pressed={value === key} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const OUTCOME = { W: "Won", L: "Lost", D: "Drawn, tied or no result" };
/** The latest results, newest first. */
export function Form({ form }: { form: Outcome[] }) {
  if (!form.length) return null;
  return (
    <span className="form">
      <span className="sr-only">Latest first: {form.map((f) => OUTCOME[f]).join(", ")}</span>
      {form.map((f, i) => (
        <span key={i} className={`form-${f}`} aria-hidden="true">
          {f}
        </span>
      ))}
    </span>
  );
}

/** Loading, error and data states, in one place. */
export function Load<T>({ state, children }: { state: { data: T | null; error: ApiError | null; loading: boolean; retry: () => void }; children: (data: T) => ReactNode }) {
  if (state.data) return <div className="stack" aria-busy={state.loading}>{children(state.data)}</div>;
  if (state.error)
    return (
      <div className="empty" role="alert">
        <h2>{state.error.status === 404 ? "Nothing here" : "This page did not load"}</h2>
        <p>{state.error.message}</p>
        {state.error.status !== 404 && (
          <button className="primary" onClick={state.retry}>
            Try again
          </button>
        )}
      </div>
    );
  return (
    <div className="card" role="status" aria-label="Loading">
      <span className="skeleton wide" />
      <span className="skeleton" />
      <span className="skeleton wide" />
    </div>
  );
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages < 2) return null;
  const go = (n: number) => {
    onPage(n);
    scrollTo({ top: 0 });
  };
  return (
    <nav className="pager" aria-label="Pages">
      <button className="secondary" disabled={page <= 1} onClick={() => go(page - 1)}>
        Previous
      </button>
      <span className="muted">
        Page {page} of {pages}
      </span>
      <button className="secondary" disabled={page >= pages} onClick={() => go(page + 1)}>
        Next
      </button>
    </nav>
  );
}

export const TeamLink = ({ name, gender }: { name: string; gender: Gender }) => <a href={`#/teams/${teamId(name, gender)}`}>{name}</a>;
export const PlayerLink = ({ id, name }: { id: string | null; name: string }) => (id ? <a href={`#/players/${id}`}>{name}</a> : <>{name}</>);

/** One real match. This week's matches have no scorecard page of ours yet, so they link to the one their source names. */
export function MatchCard({ match: m, showSeries = true, children }: { match: ArchiveMatch | RecentMatch; showSeries?: boolean; children?: ReactNode }) {
  const recent = "status" in m ? m : null;
  const href = recent && (recent.scorecard || !recent.seriesId) ? recent.scorecard : `#/results/${m.id}`;
  const text = m.result || "Not started";
  return (
    <article className="card result">
      <p className="muted small">
        {recent?.status === "playing" && <strong className="playing">In progress. </strong>}
        {m.label}, {recent ? days(m.date, recent.end) : day(m.date)}
        {showSeries && (
          <>
            {". "}
            {m.seriesId ? <a href={`#/series/${m.seriesId}`}>{m.series}</a> : m.series}
          </>
        )}
      </p>
      <ul className="sides">
        {m.teams.map((t) => {
          const scores = m.scores.filter((s) => s.team === t);
          return (
            <li key={t} className={m.winner === t ? "is-winner" : undefined}>
              <span>{t}</span>
              <span className="side-score">
                {scores.length ? scores.map((s) => `${s.runs}${s.wickets >= 10 ? "" : `/${s.wickets}`}${s.declared ? "d" : ""}`).join(" & ") : recent && recent.status !== "finished" ? "" : "did not bat"}
                {scores.length === 1 && <span className="muted small"> ({scores[0]!.overs})</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <p>
        {href ? (
          <a className="stretch" href={href}>
            {text}
          </a>
        ) : (
          text
        )}
      </p>
      <p className="muted small">
        {m.venue}
        {recent?.scorecard && ". Opens the scorecard on ESPNcricinfo"}
      </p>
      {children}
    </article>
  );
}

export function Leaders({ title, unit, rows }: { title: string; unit: string; rows: Leader[] }) {
  if (!rows.length) return null;
  return (
    <section className="card">
      <h2>{title}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Player</th>
            <th scope="col">Mat</th>
            <th scope="col">{unit}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id ?? r.name}>
              <th scope="row">
                <PlayerLink id={r.id} name={r.name} />
                <span className="how">{r.team}</span>
              </th>
              <td>{r.matches}</td>
              <td>
                <strong>{r.value}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export const Credit = ({ source, children }: { source: Source; children?: ReactNode }) => (
  <p className="muted small credit">
    {children} Match data up to {day(source.upTo)} from <a href={source.url}>{source.name}</a>, under the{" "}
    <a href="https://opendatacommons.org/licenses/by/1-0/">Open Data Commons Attribution License</a>.
  </p>
);
