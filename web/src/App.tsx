import { useEffect, useState } from "react";
import { Announcer } from "./Announcer";
import { Browse, isSection, SECTIONS } from "./browse/Browse";
import { Scoreboard } from "./Scoreboard";
import { useSession } from "./session";
import { useFeed } from "./useFeed";
import { Ask } from "./views/Ask";
import { Chat } from "./views/Chat";
import { Live } from "./views/Live";
import { Matches } from "./views/Matches";
import { Predict } from "./views/Predict";
import { Scorecard } from "./views/Scorecard";

const MAIN = { live: "Live", card: "Scorecard" } as const;
const SIDE = { predict: "Predict", chat: "Chat", ask: "Ask" } as const;
type MainTab = keyof typeof MAIN;
type SideTab = keyof typeof SIDE;

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, "").split("/");
  const [parts, setParts] = useState(read);
  useEffect(() => {
    const update = () => setParts(read());
    addEventListener("hashchange", update);
    return () => removeEventListener("hashchange", update);
  }, []);
  return parts;
}

export function App() {
  const [first, tab, sub] = useRoute();
  const { user, openLogin, logout } = useSession();
  // On a phone the sections scroll sideways, so bring the open one into view.
  useEffect(() => {
    document.querySelector(".sections [aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [first]);
  return (
    <>
      <header className="topbar">
        <a className="brand" href="#/demo/live">
          <img src="/icon.svg" alt="" width="28" height="28" />
          Krikbuzz Live
        </a>
        <nav aria-label="Account">
          {user ? (
            <button className="link" onClick={logout} title={`Logged in as ${user.name}`}>
              Log out
            </button>
          ) : (
            <button className="link" onClick={openLogin}>
              Log in
            </button>
          )}
        </nav>
      </header>
      <nav className="sections" aria-label="Sections">
        <a href="#/demo/live" aria-current={first !== "matches" && !isSection(first) ? "page" : undefined}>
          Live
        </a>
        <a href="#/matches" aria-current={first === "matches" ? "page" : undefined}>
          Matches
        </a>
        {Object.entries(SECTIONS).map(([key, label]) => (
          <a key={key} href={`#/${key}/men`} aria-current={first === key ? "page" : undefined}>
            {label}
          </a>
        ))}
      </nav>
      {isSection(first) ? <Browse section={first} id={tab} tab={sub} /> : first === "matches" ? <Matches /> : <Match key={first || "demo"} id={first || "demo"} tab={tab || "live"} />}
    </>
  );
}

function Match({ id, tab }: { id: string; tab: string }) {
  const feed = useFeed(id);
  const [main, setMain] = useState<MainTab>("live");
  const [side, setSide] = useState<SideTab>("predict");
  useEffect(() => {
    if (tab in MAIN) setMain(tab as MainTab);
    if (tab in SIDE) setSide(tab as SideTab);
  }, [tab]);

  if (!feed) return null;
  if (feed.connection === "missing")
    return (
      <main className="page">
        <div className="empty">
          <h1>Match not found</h1>
          <p>This link may be old.</p>
          <a className="primary" href="#/matches">
            See all matches
          </a>
        </div>
      </main>
    );

  const link = (key: string, label: string, current: boolean) => (
    <a key={key} href={`#/${id}/${key}`} aria-current={current ? "page" : undefined}>
      {label}
    </a>
  );
  const onMain = tab in MAIN;
  return (
    <main className="page">
      <Scoreboard feed={feed} />
      <Announcer feed={feed} />
      <div className="columns">
        <section className="column" data-shown={onMain}>
          <nav className="tabs" aria-label="Match">
            {Object.entries(MAIN).map(([k, label]) => link(k, label, main === k))}
          </nav>
          {main === "live" ? <Live feed={feed} /> : <Scorecard feed={feed} />}
        </section>
        <section className="column side" data-shown={!onMain}>
          <nav className="tabs" aria-label="Join in">
            {Object.entries(SIDE).map(([k, label]) => link(k, label, side === k))}
          </nav>
          {side === "predict" && <Predict feed={feed} />}
          {side === "chat" && <Chat feed={feed} />}
          {side === "ask" && <Ask feed={feed} />}
        </section>
      </div>
      <nav className="bottom" aria-label="Match sections">
        {Object.entries({ ...MAIN, ...SIDE }).map(([k, label]) => link(k, label, tab === k))}
      </nav>
    </main>
  );
}
