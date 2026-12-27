import { useEffect, useState } from "react";
import { Avatar } from "./Avatar";
import { Announcer } from "./Announcer";
import { Browse, isSection, SECTIONS } from "./browse/Browse";
import { Scoreboard } from "./Scoreboard";
import { useSession } from "./session";
import { useFeed } from "./useFeed";
import { Account } from "./views/Account";
import { Ask } from "./views/Ask";
import { Chat } from "./views/Chat";
import { Live } from "./views/Live";
import { Matches } from "./views/Matches";
import { Predict } from "./views/Predict";
import { Search } from "./views/Search";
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
  const { user, openLogin } = useSession();
  const elsewhere = first === "matches" || first === "account" || first === "search" || isSection(first);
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
        <nav aria-label="Search and account">
          <a className="find" href="#/search" aria-label="Search" aria-current={first === "search" ? "page" : undefined}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m15.5 15.5 5 5" />
            </svg>
            <span aria-hidden="true">Search teams, players, series</span>
          </a>
          {user ? (
            <a className="account-link" href="#/account" aria-current={first === "account" ? "page" : undefined}>
              <Avatar name={user.name} />
              <span>Account</span>
            </a>
          ) : (
            <button className="link" onClick={openLogin}>
              Log in
            </button>
          )}
        </nav>
      </header>
      <nav className="sections" aria-label="Sections">
        <a href="#/demo/live" aria-current={elsewhere ? undefined : "page"}>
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
      {isSection(first) ? (
        <Browse section={first} id={tab} tab={sub} />
      ) : first === "matches" ? (
        <Matches />
      ) : first === "account" ? (
        <Account />
      ) : first === "search" ? (
        <Search initial={tab ?? ""} />
      ) : (
        <Match key={first || "demo"} id={first || "demo"} tab={tab || "live"} />
      )}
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
