import { formatOvers, runRate, strikeRate, type InningsState } from "../../../shared/scoring";
import type { MatchInfo } from "../../../shared/types";
import type { Feed } from "../useFeed";

export function Scorecard({ feed }: { feed: Feed }) {
  const { innings } = feed.state;
  if (!innings.length)
    return (
      <div className="empty">
        <h2>No scorecard yet</h2>
        <p>Batting and bowling figures appear after the first ball.</p>
      </div>
    );
  return (
    <>
      {[...innings].reverse().map((inn) => (
        <Innings key={inn.number} inn={inn} team={feed.match && [feed.match.home, feed.match.away].find((t) => t.code === inn.batting)} />
      ))}
    </>
  );
}

function Innings({ inn, team }: { inn: InningsState; team: MatchInfo["home"] | null | undefined }) {
  const { extras: e } = inn;
  const yetToBat = (team?.players ?? []).filter((p) => !inn.batters.some((b) => b.name === p));
  return (
    <article className="card">
      <div className="row-between">
        <h2>{team?.name ?? inn.batting}</h2>
        <p className="figure">
          {inn.runs}/{inn.wickets} <span className="muted">({formatOvers(inn.legalBalls)})</span>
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
          {inn.batters.map((b) => (
            <tr key={b.name}>
              <th scope="row">
                {b.name}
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
      <p className="small">
        Extras {e.wide + e.noball + e.bye + e.legbye}{" "}
        <span className="muted">
          (wides {e.wide}, no-balls {e.noball}, byes {e.bye}, leg-byes {e.legbye})
        </span>
      </p>
      {yetToBat.length > 0 && (
        <p className="small">
          {inn.closed ? "Did not bat" : "Yet to bat"} <span className="muted">{yetToBat.join(", ")}</span>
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
          {inn.bowlers.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}</th>
              <td>{formatOvers(b.legalBalls)}</td>
              <td>{b.maidens}</td>
              <td>{b.runs}</td>
              <td>
                <strong>{b.wickets}</strong>
              </td>
              <td>{runRate(b.runs, b.legalBalls).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {inn.fallOfWickets.length > 0 && (
        <p className="small">
          Fall of wickets{" "}
          <span className="muted">{inn.fallOfWickets.map((w) => `${w.runs}/${w.wicket} (${w.player}, ${w.overs})`).join(", ")}</span>
        </p>
      )}
    </article>
  );
}
