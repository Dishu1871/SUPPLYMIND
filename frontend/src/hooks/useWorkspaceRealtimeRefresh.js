import { useEffect, useRef } from "react";
import { WORKSPACE_REMOTE_DATA_CHANGED_EVENT } from "../lib/api.js";

export function useWorkspaceRealtimeRefresh(refresh) {
  const refreshRef = useRef(refresh);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    let refreshTimer;
    const handleWorkspaceChange = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        Promise.resolve(refreshRef.current()).catch(() => {});
      }, 200);
    };

    window.addEventListener(WORKSPACE_REMOTE_DATA_CHANGED_EVENT, handleWorkspaceChange);
    return () => {
      clearTimeout(refreshTimer);
      window.removeEventListener(WORKSPACE_REMOTE_DATA_CHANGED_EVENT, handleWorkspaceChange);
    };
  }, []);
}
