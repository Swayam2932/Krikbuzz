import { useEffect } from "react";
import type { Gender } from "../../../shared/archive";
import { PlayerPage, PlayersList } from "./Players";
import { RankingsPage } from "./Rankings";
import { ResultPage, ResultsList } from "./Results";
import { SchedulePage } from "./Schedule";
import { SeriesList, SeriesPage } from "./Series";
import { TeamPage, TeamsList } from "./Teams";

export const SECTIONS = { series: "Series", schedule: "Schedule", results: "Results", teams: "Teams", players: "Players", rankings: "Rankings" } as const;
export type Section = keyof typeof SECTIONS;
export const isSection = (name: string | undefined): name is Section => name !== undefined && Object.hasOwn(SECTIONS, name);

/** `#/teams/women` is a list, `#/teams/india-women` is one page. */
export function Browse({ section, id }: { section: Section; id: string | undefined }) {
  useEffect(() => {
    scrollTo({ top: 0 });
  }, [section, id]);
  const gender: Gender | null = !id || id === "men" ? "men" : id === "women" ? "women" : null;
  return (
    <main className="page narrow browse" key={`${section}/${id}`}>
      {render(section, gender, id ?? "")}
    </main>
  );
}

function render(section: Section, gender: Gender | null, id: string) {
  switch (section) {
    case "series":
      return gender ? <SeriesList gender={gender} /> : <SeriesPage id={id} />;
    case "results":
      return gender ? <ResultsList gender={gender} /> : <ResultPage id={id} />;
    case "teams":
      return gender ? <TeamsList gender={gender} /> : <TeamPage id={id} />;
    case "players":
      return gender ? <PlayersList gender={gender} /> : <PlayerPage id={id} />;
    case "rankings":
      return <RankingsPage gender={gender ?? "men"} />;
    case "schedule":
      return <SchedulePage gender={gender ?? "men"} />;
  }
}
