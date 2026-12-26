import { useState } from "react";
import type { FormTable, Gender, RankingRow, RankingTable } from "../../../shared/archive";
import { useApi } from "../useApi";
import { Credit, day, Filter, Head, Leaders, Load, type Source } from "./parts";

type Format = "Test" | "ODI" | "T20I";
const TITLES: Record<RankingTable["type"], string> = { teams: "Teams", batting: "Batting", bowling: "Bowling", allrounders: "All-rounders" };

interface Data {
  rankingSource: { name: string; url: string };
  tables: (Omit<RankingTable, "rows"> & { rows: (RankingRow & { id: string | null })[] })[];
  form: FormTable[];
  source: Source;
}

export function RankingsPage({ gender }: { gender: Gender }) {
  const state = useApi<Data>(`/rankings?gender=${gender}`);
  const [format, setFormat] = useState<Format>("T20I");
  const formats: Format[] = gender === "men" ? ["Test", "ODI", "T20I"] : ["ODI", "T20I"];
  const shown = formats.includes(format) ? format : "T20I";
  return (
    <>
      <Head title="ICC rankings" section="rankings" gender={gender} />
      <Filter label="Format" options={formats.map((f) => [f, f])} value={shown} onChange={setFormat} />
      <Load state={state}>
        {(d) => {
          const form = d.form.find((f) => f.format === shown);
          return (
            <>
              <div className="pair">
                {d.tables
                  .filter((t) => t.format === shown)
                  .map((t) => (
                    <section className="card" key={t.type}>
                      <div>
                        <h2>{TITLES[t.type]}</h2>
                        <p className="muted small">As of {day(t.asOf)}</p>
                      </div>
                      <ol className="rows">
                        {t.rows.map((r) => (
                          <li key={r.name}>
                            <span className="rank">{r.rank}</span>
                            <span className="grow">
                              {r.id ? <a href={`#/${t.type === "teams" ? "teams" : "players"}/${r.id}`}>{r.name}</a> : r.name}
                              {r.team && <span className="how">{r.team}</span>}
                            </span>
                            <strong>{r.rating}</strong>
                          </li>
                        ))}
                      </ol>
                    </section>
                  ))}
              </div>
              <p className="muted small">
                From the <a href={d.rankingSource.url}>{d.rankingSource.name}</a>. The number on the right is the rating. Wikipedia text is under <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. For today's list see the{" "}
                <a href="https://www.icc-cricket.com/rankings">ICC site</a>.
              </p>
              {form && (
                <>
                  <h2>
                    {gender === "men" ? "Men's" : "Women's"} {shown} form since {day(form.since)}
                  </h2>
                  <div className="pair">
                    <Leaders title="Most runs" unit="Runs" rows={form.runs} />
                    <Leaders title="Most wickets" unit="Wkts" rows={form.wickets} />
                  </div>
                </>
              )}
              <Credit source={d.source} />
            </>
          );
        }}
      </Load>
    </>
  );
}
