import type { FixtureSeries, Gender } from "../../../shared/archive";
import { useApi } from "../useApi";
import { day, days, Head, Load, month } from "./parts";

export function SchedulePage({ gender }: { gender: Gender }) {
  const state = useApi<{ checkedOn: string; series: FixtureSeries[] }>(`/schedule?gender=${gender}`);
  return (
    <>
      <Head title="Schedule" section="schedule" gender={gender} />
      <Load state={state}>
        {(d) => (
          <>
            {d.series.length === 0 && <p className="empty">No upcoming series are listed yet.</p>}
            {d.series.map((s) => (
              <article className="card" key={`${s.name}${s.start}`}>
                <div>
                  <h2>{s.name}</h2>
                  <p className="muted">
                    {s.monthOnly ? `${month(s.start)}, dates not announced` : s.end ? days(s.start, s.end) : `From ${day(s.start)}`}
                    {s.note && `. ${s.note}`}
                  </p>
                </div>
                {s.fixtures.length > 0 && (
                  <ul className="rows fixtures">
                    {s.fixtures.map((f) => (
                      <li key={`${f.date}${f.label}`}>
                        <span className="grow">
                          <strong>{f.label}</strong>
                          {f.venue && <span className="how">{f.venue}</span>}
                        </span>
                        <span className="fixture-date">{days(f.date, f.end ?? null)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="small">
                  <a href={s.source}>Source</a>
                </p>
              </article>
            ))}
            <p className="muted small">Checked on {day(d.checkedOn)}. Dates can change, so check before you travel. Finished matches drop off this list by themselves.</p>
          </>
        )}
      </Load>
    </>
  );
}
