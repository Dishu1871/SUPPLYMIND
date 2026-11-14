import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api, createWorkspaceEventSource, WORKSPACE_REMOTE_DATA_CHANGED_EVENT } from "../lib/api.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [realtimeStatus, setRealtimeStatus] = useState("offline");

  useEffect(() => {
    let active = true;
    api.me()
      .then((result) => {
        if (active) setUser(result.user);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setRealtimeStatus("offline");
      return undefined;
    }

    let active = true;
    setRealtimeStatus("connecting");
    const source = createWorkspaceEventSource();
    const markConnected = () => { if (active) setRealtimeStatus("connected"); };
    source.onopen = markConnected;
    source.onerror = () => { if (active) setRealtimeStatus("reconnecting"); };
    source.addEventListener("ready", markConnected);
    source.addEventListener("workspace-change", () => {
      if (!active) return;
      markConnected();
      window.dispatchEvent(new Event(WORKSPACE_REMOTE_DATA_CHANGED_EVENT));
    });

    return () => {
      active = false;
      source.close();
    };
  }, [user?.id]);

  const value = useMemo(
    () => ({
      user,
      loading,
      realtimeStatus,
      async signIn(credentials) {
        const result = await api.login(credentials);
        setUser(result.user);
        return result.user;
      },
      async signUp(details) {
        const result = await api.register(details);
        setUser(result.user);
        return result.user;
      },
      async acceptInvitation(token, details) {
        const result = await api.acceptInvitation(token, details);
        setUser(result.user);
        return result.user;
      },
      async signOut() {
        try {
          await api.logout();
        } finally {
          setUser(null);
        }
      },
    }),
    [user, loading, realtimeStatus],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}
