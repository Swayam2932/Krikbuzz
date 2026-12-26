import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "./api";

/** Loads a page of data. The old data stays on screen while the next page or filter loads. */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setState((s) => ({ ...s, error: null, loading: true }));
    api<T>(path)
      .then((data) => current && setState({ data, error: null, loading: false }))
      .catch((error: ApiError) => current && setState({ data: null, error, loading: false }));
    return () => {
      current = false;
    };
  }, [path, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
