import { useEffect, useState } from "react";
import { factLine } from "../../shared/simulator";
import type { Feed } from "./useFeed";

/** Tells screen readers about the big moments only. Reading out every ball would never stop. */
export function Announcer({ feed }: { feed: Feed }) {
  const [text, setText] = useState("");
  useEffect(
    () =>
      feed.listen((m) => {
        if (m.type !== "ball" || Date.now() - Date.parse(m.at) > 10_000) return;
        const score = `${m.score.runs} for ${m.score.wickets} after ${m.score.overs} overs.`;
        if (m.wicket || m.boundary) setText(`${factLine(m)} ${score}`);
        else if (m.overEnd) setText(`End of over ${m.over}. ${score}`);
      }),
    [feed],
  );
  return (
    <p className="sr-only" role="status">
      {text}
    </p>
  );
}
