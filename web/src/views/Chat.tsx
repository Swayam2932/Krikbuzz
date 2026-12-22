import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatMessage } from "../../../shared/types";
import { api } from "../api";
import { clock } from "../format";
import { useSession } from "../session";
import type { Feed } from "../useFeed";

export function Chat({ feed }: { feed: Feed }) {
  const { user, openLogin } = useSession();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);

  const merge = useCallback((incoming: ChatMessage[]) => {
    setMessages((old) => {
      const byId = new Map([...(old ?? []), ...incoming].map((m) => [m.id, m]));
      return [...byId.values()].sort((a, b) => a.id - b.id).slice(-200);
    });
  }, []);

  const load = useCallback(() => {
    setFailed(false);
    api<{ messages: ChatMessage[] }>(`/matches/${feed.id}/chat`)
      .then((r) => merge(r.messages))
      .catch(() => setFailed(true));
  }, [feed.id, merge]);

  useEffect(load, [load]);
  useEffect(
    () =>
      feed.listen((m) => {
        if (m.type === "chat") merge([m.message]);
        // "hello" means the connection is new, so messages sent while it was down are fetched.
        if (m.type === "hello") load();
      }),
    [feed, merge, load],
  );
  useEffect(() => {
    if (pinned.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!user) return openLogin();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { message } = await api<{ message: ChatMessage }>(`/matches/${feed.id}/chat`, { text });
      pinned.current = true;
      merge([message]);
      setText("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card talk">
      <h2>Fan chat</h2>
      <ol
        ref={list}
        className="messages"
        tabIndex={0}
        aria-label="Messages"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {failed && !messages && (
          <li className="error">
            Messages did not load.{" "}
            <button className="link" onClick={load}>
              Try again
            </button>
          </li>
        )}
        {!failed && !messages && <li><span className="skeleton wide" aria-label="Loading" /></li>}
        {messages?.length === 0 && <li className="muted">No messages yet. Say something about the match.</li>}
        {messages?.map((m) => (
          <li key={m.id} className={m.userId === user?.id ? "is-me" : ""}>
            <p className="muted small">
              <strong>{m.name}</strong> {clock(m.at)}
            </p>
            <p>{m.text}</p>
          </li>
        ))}
      </ol>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <form className="compose" onSubmit={send}>
        <label className="sr-only" htmlFor="chat-text">
          Your message
        </label>
        <input id="chat-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder={user ? "Write a message" : "Log in to chat"} autoComplete="off" />
        <button className="primary" disabled={busy}>
          {user ? "Send" : "Log in"}
        </button>
      </form>
    </article>
  );
}
