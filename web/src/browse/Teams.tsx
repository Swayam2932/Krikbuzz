import { FULL_MEMBERS, type ArchiveMatch, type Gender, type TeamInfo } from "../../../shared/archive";
import { useApi } from "../useApi";
import { Credit, day, Head, Load, MatchCard, PlayerLink, plural, type Source } from "./parts";

const FIRST = ["Indian Premier League", "Women's Premier League"];
const FORM = { W: "Won", L: "Lost", D: "Drawn, tied or no result" };

const place = (t: Omit<TeamInfo, "squad">) => (FIRST.includes(t.competition ?? "") ? 0 : t.kind === "league" ? 1 : 2);

function Form({ form }: { form: TeamInfo["form"] }) {
  return (
    <span className="form">
      <span className="sr-only">Latest first: {form.map((f) => FORM[f]).join(", ")}</span>
      {form.map((f, i) => (
        <span key={i} className={`form-${f}`} aria-hidden="true">
          {f}
        </span>
      ))}
    </span>
  );
}

function Group({ title, teams }: { title: string; teams: Omit<TeamInfo, "squad">[] }) {
  if (!teams.length) return null;
  return (
    <section className="card">
      <h2>{title}</h2>
      <ul className="rows links team-grid">
        {teams.map((t) => (
          <li key={t.id}>
            <a className="grow" href={`#/teams/${t.id}`}>
              <strong>{t.name}</strong>
            </a>
            <Form form={t.form} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TeamsList({ gender }: { gender: Gender }) {
  const state = useApi<{ teams: Omit<TeamInfo, "squad">[]; source: Source }>(`/teams?gender=${gender}`);
  return (
    <>
      <Head title="Teams" section="teams" gender={gender} />
      <Load state={state}>
        {({ teams, source }) => {
          const international = teams.filter((t) => t.kind === "international");
          const clubs = teams.filter((t) => t.kind !== "international").sort((a, b) => place(a) - place(b));
          return (
            <>
              <Group title="Main international teams" teams={FULL_MEMBERS.flatMap((n) => international.filter((t) => t.name === n))} />
              {[...Map.groupBy(clubs, (t) => t.competition ?? "Other")].map(([name, list]) => (
                <Group key={name} title={name} teams={list} />
              ))}
              <Group title="More international teams" teams={international.filter((t) => !FULL_MEMBERS.includes(t.name))} />
              <Credit source={source}>Letters show the last five results, latest first. Teams that have not played for a year are left out. So is Afghanistan, because Cricsheet does not publish its matches.</Credit>
            </>
          );
        }}
      </Load>
    </>
  );
}

export function TeamPage({ id }: { id: string }) {
  const state = useApi<{ team: TeamInfo; matches: ArchiveMatch[]; since: string; source: Source }>(`/teams/${encodeURIComponent(id)}`);
  return (
    <Load state={state}>
      {({ team: t, matches, since, source }) => (
        <>
          <header className="browse-head">
            <h1>{t.name}</h1>
            <p className="muted">
              {t.gender === "men" ? "Men's" : "Women's"} team{t.competition && `, ${t.competition}`}. In the {plural(t.matches, "match")} we have scorecards for: {t.won} won, {t.lost} lost.
            </p>
            <Form form={t.form} />
          </header>
          {t.squad.length > 0 && (
            <section className="card">
              <h2>Players since {day(since)}</h2>
              <ul className="rows team-grid">
                {t.squad.map((p) => (
                  <li key={p.id}>
                    <PlayerLink id={p.id} name={p.name} />
                    <span className="muted small">{plural(p.matches, "match")}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <h2>Recent results</h2>
          {matches.map((m) => (
            <MatchCard key={m.id} match={m} />
          ))}
          <Credit source={source} />
        </>
      )}
    </Load>
  );
}
