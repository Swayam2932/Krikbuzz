import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Feed } from "../useFeed";

interface Exchange {
  id: number;
  question: string;
  answer: string | null;
  failed: boolean;
}

const SUGGESTIONS = ["Who is the top scorer?", "Who has the most wickets?", "What is the required run rate?", "How was the last over?"];

interface Recogniser {
  lang: string;
  start(): void;
  abort(): void;
  onresult: ((e: { results: { transcript: string }[][] }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
const Recognition = ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) as (new () => Recogniser) | undefined;

export function Ask({ feed }: { feed: Feed }) {
  const [log, setLog] = useState<Exchange[]>([]);
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recogniser = useRef<Recogniser | null>(null);
  const nextId = useRef(1);
  useEffect(() => () => recogniser.current?.abort(), []);

  const busy = log.at(-1)?.answer === null;

  async function ask(question: string, aloud = false) {
    if (!question.trim() || busy) return;
    const id = nextId.current++;
    const finish = (answer: string, failed = false) => setLog((l) => l.map((x) => (x.id === id ? { ...x, answer, failed } : x)));
    setLog((l) => [...l.slice(-19), { id, question: question.trim(), answer: null, failed: false }]);
    setText("");
    try {
      const { answer } = await api<{ answer: string }>(`/matches/${feed.id}/ask`, { question });
      finish(answer);
      if (aloud && "speechSynthesis" in window) speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(answer), { lang: "en-IN" }));
    } catch (err) {
      finish((err as Error).message, true);
    }
  }

  function listen() {
    if (listening) return recogniser.current?.abort();
    const r = new Recognition!();
    recogniser.current = r;
    r.lang = "en-IN";
    r.onresult = (e) => void ask(e.results[0]![0]!.transcript, true);
    r.onerror = (e) => {
      if (e.error === "not-allowed") setVoiceError("Allow the microphone in your browser settings to ask by voice.");
      else if (e.error !== "aborted") setVoiceError("I could not hear that. Try again or type your question.");
    };
    r.onend = () => setListening(false);
    setVoiceError(null);
    setListening(true);
    r.start();
  }

  return (
    <article className="card talk">
      <h2>Ask the match</h2>
      <p className="muted small">Answers come only from this match's scorecard.</p>
      <ol className="messages" aria-live="polite">
        {log.map((x) => (
          <li key={x.id}>
            <p className="question">{x.question}</p>
            <p className={x.failed ? "error" : ""}>{x.answer ?? "Checking the scorecard"}</p>
          </li>
        ))}
      </ol>
      <div className="chips">
        {SUGGESTIONS.map((s) => (
          <button key={s} className="chip" disabled={busy} onClick={() => ask(s)}>
            {s}
          </button>
        ))}
      </div>
      {voiceError && (
        <p className="error" role="alert">
          {voiceError}
        </p>
      )}
      <form
        className="compose"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text);
        }}
      >
        <label className="sr-only" htmlFor="ask-text">
          Your question
        </label>
        <input id="ask-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder={listening ? "Listening" : "Ask about this match"} autoComplete="off" />
        {Recognition && (
          <button type="button" className="secondary" aria-pressed={listening} onClick={listen}>
            {listening ? "Stop" : "Speak"}
          </button>
        )}
        <button className="primary" disabled={busy}>
          Ask
        </button>
      </form>
    </article>
  );
}
