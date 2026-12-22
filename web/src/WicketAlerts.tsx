import { useEffect, useState } from "react";
import { api } from "./api";

const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const keyBytes = (base64: string) => Uint8Array.from(atob(base64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Turns wicket notifications on for two hours, because the demo match never ends. */
export function WicketAlerts({ matchId }: { matchId: string }) {
  const storageKey = `kb:alerts:${matchId}`;
  const [until, setUntil] = useState(() => Number(localStorage.getItem(storageKey) ?? 0));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const on = until > Date.now();

  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => setUntil(0), until - Date.now());
    return () => clearTimeout(t);
  }, [on, until]);

  if (!supported || !import.meta.env.PROD) return null;

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      const registration = await navigator.serviceWorker.ready;
      const current = await registration.pushManager.getSubscription();
      if (on) {
        if (current) {
          await api("/push/unsubscribe", { endpoint: current.endpoint });
          await current.unsubscribe();
        }
        localStorage.removeItem(storageKey);
        setUntil(0);
        return;
      }
      if ((await Notification.requestPermission()) !== "granted") {
        setError("Allow notifications in your browser settings first.");
        return;
      }
      const { key } = await api<{ key: string }>("/push/key");
      const sub = current ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
      const { expiresAt } = await api<{ expiresAt: string }>("/push/subscribe", { matchId, subscription: sub.toJSON() });
      localStorage.setItem(storageKey, String(Date.parse(expiresAt)));
      setUntil(Date.parse(expiresAt));
    } catch {
      setError("Wicket alerts could not be changed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="alerts">
      <button className="chip" aria-pressed={on} disabled={busy} onClick={toggle}>
        {on ? "Wicket alerts on" : "Get wicket alerts"}
      </button>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
