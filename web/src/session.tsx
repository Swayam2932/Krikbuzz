import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { User } from "../../shared/types";
import { api, ApiError, getToken, setToken } from "./api";
import { AuthDialog } from "./AuthDialog";

interface Session {
  user: User | null;
  openLogin: () => void;
  logout: () => void;
  setUser: (user: User) => void;
}

const USER_KEY = "kb:user";
const savedUser = (): User | null => (getToken() ? JSON.parse(localStorage.getItem(USER_KEY) ?? "null") : null);

const Context = createContext<Session>(null!);
export const useSession = () => useContext(Context);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(savedUser);
  const [asking, setAsking] = useState(false);

  useEffect(() => localStorage.setItem(USER_KEY, JSON.stringify(user)), [user]);
  useEffect(() => {
    if (!getToken()) return;
    api<{ user: User }>("/auth/me")
      .then((r) => setUser(r.user))
      .catch((err: ApiError) => {
        if (err.status !== 401) return;
        setToken(null);
        setUser(null);
      });
  }, []);

  const openLogin = useCallback(() => setAsking(true), []);
  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);
  const value = useMemo(() => ({ user, openLogin, logout, setUser }), [user, openLogin, logout]);

  return (
    <Context.Provider value={value}>
      {children}
      {asking && (
        <AuthDialog
          onClose={() => setAsking(false)}
          onDone={(token, u) => {
            setToken(token);
            setUser(u);
            setAsking(false);
          }}
        />
      )}
    </Context.Provider>
  );
}
