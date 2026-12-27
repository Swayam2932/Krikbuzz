import { useState, type FormEvent, type ReactNode } from "react";
import type { Account as AccountData, Prediction, User } from "../../../shared/types";
import { api } from "../api";
import { Avatar } from "../Avatar";
import { day, Load } from "../browse/parts";
import { useSession } from "../session";
import { useApi } from "../useApi";

const TABS = { profile: "My profile", predictions: "My predictions", security: "Password", delete: "Delete account" } as const;
type Tab = keyof typeof TABS;

export function Account() {
  const { user, openLogin } = useSession();
  if (user) return <Details key={user.id} user={user} />;
  return (
    <main className="page narrow browse">
      <div className="empty">
        <h1>Your account</h1>
        <p>Log in to see your profile, points and predictions.</p>
        <button className="primary" onClick={openLogin}>
          Log in or sign up
        </button>
      </div>
    </main>
  );
}

function Details({ user }: { user: User }) {
  const { logout } = useSession();
  const [tab, setTab] = useState<Tab>("profile");
  const state = useApi<AccountData>("/account");
  return (
    <main className="page browse account">
      <h1>My account</h1>
      <div className="account-grid">
        <nav className="card account-menu" aria-label="Account sections">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} aria-current={t === tab ? "page" : undefined} onClick={() => setTab(t)}>
              {TABS[t]}
              <span className="chevron" aria-hidden="true" />
            </button>
          ))}
          <button className="log-out" onClick={logout}>
            Log out
          </button>
        </nav>
        <div className="stack">
          {tab === "profile" && <Profile user={user} state={state} />}
          {tab === "predictions" && <Load state={state}>{(d) => <Predictions list={d.predictions} />}</Load>}
          {tab === "security" && <ChangePassword />}
          {tab === "delete" && <DeleteAccount admin={user.role === "admin"} />}
        </div>
      </div>
    </main>
  );
}

function Profile({ user, state }: { user: User; state: ReturnType<typeof useApi<AccountData>> }) {
  const { setUser } = useSession();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <section className="card">
        <div className="profile-head">
          <Avatar name={user.name} large />
          <div>
            <h2>{user.name}</h2>
            <p className="muted">
              {user.role === "admin" ? "Match admin" : "Fan"}
              {state.data && ` since ${day(state.data.joined)}`}
            </p>
          </div>
        </div>
        {editing ? (
          <Form
            action="Save name"
            onSubmit={async (values) => {
              setUser((await api<{ user: User }>("/account/name", values)).user);
              setEditing(false);
              return null;
            }}
            onCancel={() => setEditing(false)}
          >
            <label>
              Name
              <input name="name" defaultValue={user.name} maxLength={40} autoComplete="nickname" autoFocus required />
            </label>
          </Form>
        ) : (
          <dl className="fields">
            <div>
              <dt>Name</dt>
              <dd>{user.name}</dd>
              <button className="link" onClick={() => setEditing(true)}>
                Edit<span className="sr-only"> name</span>
              </button>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{user.email}</dd>
            </div>
          </dl>
        )}
        <p className="muted small">Your name shows in chat and on the leaderboard. Your email is never shown to other fans.</p>
      </section>
      <Load state={state}>
        {({ stats }) => (
          <section className="card">
            <h2>My points</h2>
            <dl className="numbers">
              {([["Points", stats.points], ["Overs predicted", stats.predictions], ["Exact", stats.exact], ["Close", stats.near], ["Chat messages", stats.messages]] as const).map(([name, value]) => (
                <div key={name}>
                  <dd>{value}</dd>
                  <dt>{name}</dt>
                </div>
              ))}
            </dl>
            {stats.predictions === 0 && (
              <p>
                You have not predicted an over yet. <a href="#/demo/predict">Predict the next one</a>
              </p>
            )}
          </section>
        )}
      </Load>
    </>
  );
}

const outcome = (p: Prediction) => (p.status === "open" ? "Waiting for the over" : p.status === "void" ? "Over not bowled" : `${p.runs} runs, ${p.points} points`);

function Predictions({ list }: { list: Prediction[] }) {
  if (!list.length)
    return (
      <div className="card">
        <p>
          Nothing here yet. <a href="#/demo/predict">Predict the next over</a>
        </p>
      </div>
    );
  return (
    <section className="card">
      <h2>My last {list.length} predictions</h2>
      <ul className="rows">
        {list.map((p) => (
          <li key={`${p.round} ${p.innings} ${p.over}`}>
            <span className="grow">
              Over {p.over}, innings {p.innings}
              <span className="how">You said {p.bucket} runs</span>
            </span>
            <strong>{outcome(p)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChangePassword() {
  return (
    <section className="card">
      <h2>Change password</h2>
      <Form
        action="Change password"
        onSubmit={async (values, form) => {
          await api("/account/password", values);
          form.reset();
          return "Your password is changed.";
        }}
      >
        <label>
          Current password
          <input name="current" type="password" autoComplete="current-password" required />
        </label>
        <label>
          New password
          <input name="next" type="password" minLength={8} autoComplete="new-password" aria-describedby="next-hint" required />
        </label>
        <p id="next-hint" className="hint">
          At least 8 characters.
        </p>
      </Form>
    </section>
  );
}

function DeleteAccount({ admin }: { admin: boolean }) {
  const { logout } = useSession();
  return (
    <section className="card">
      <h2>Delete account</h2>
      {admin ? (
        <p>The match admin's account is set up on the server, so it cannot be deleted here.</p>
      ) : (
        <>
          <p>This deletes your account, predictions, points, votes and chat messages for good. It cannot be undone.</p>
          <Form
            action="Delete my account"
            onSubmit={async (values) => {
              await api("/account/delete", values);
              logout();
              return null;
            }}
          >
            <label>
              Your password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
          </Form>
        </>
      )}
    </section>
  );
}

/** Sends the fields, then shows the message that comes back or what went wrong. */
function Form({ action, onSubmit, onCancel, children }: { action: string; onSubmit: (values: Record<string, FormDataEntryValue>, form: HTMLFormElement) => Promise<string | null>; onCancel?: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      setDone(await onSubmit(Object.fromEntries(new FormData(form)), form));
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  return (
    <form className="account-form" onSubmit={submit}>
      {children}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {done && <p role="status">{done}</p>}
      <div className="chips">
        <button className="primary" disabled={busy}>
          {action}
        </button>
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
