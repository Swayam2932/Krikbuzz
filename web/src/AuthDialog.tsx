import { useEffect, useRef, useState, type FormEvent } from "react";
import type { User } from "../../shared/types";
import { api } from "./api";

export function AuthDialog({ onClose, onDone }: { onClose: () => void; onDone: (token: string, user: User) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  useEffect(() => dialog.current?.showModal(), []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ token: string; user: User }>(`/auth/${mode}`, form);
      onDone(res.token, res.user);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby="auth-title" onClose={onClose}>
      <form onSubmit={submit}>
        <h2 id="auth-title">{signup ? "Create your account" : "Log in"}</h2>
        <p className="muted">You need an account to predict overs, vote and chat.</p>
        {signup && (
          <label>
            Name
            <input name="name" autoComplete="nickname" maxLength={40} required />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            minLength={signup ? 8 : undefined}
            autoComplete={signup ? "new-password" : "current-password"}
            aria-describedby={signup ? "password-hint" : undefined}
            required
          />
        </label>
        {signup && (
          <p id="password-hint" className="hint">
            At least 8 characters.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {signup ? "Create account" : "Log in"}
        </button>
        <div className="dialog-foot">
          <button
            type="button"
            className="link"
            onClick={() => {
              setMode(signup ? "login" : "signup");
              setError(null);
            }}
          >
            {signup ? "I already have an account" : "Create an account instead"}
          </button>
          <button type="button" className="link" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
