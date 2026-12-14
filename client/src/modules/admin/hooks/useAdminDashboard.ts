import { useCallback, useEffect, useRef, useState } from "react";
import { getAdminDashboard } from "../services/adminDashboard.service";
import type { AdminDashboard } from "../types/dashboard.types";

/** How often the dashboard re-reads while the tab is visible. */
export const DASHBOARD_POLL_MS = 60_000;

export interface AdminDashboardState {
  /** The last figures that loaded. Kept when a later refresh fails. */
  data: AdminDashboard | null;
  /** True until the first read has finished, successfully or not. */
  loading: boolean;
  /** The first read failed and there is nothing to show. */
  failed: boolean;
  /** A refresh failed after figures had loaded: the figures shown are older. */
  stale: boolean;
  /** Read again now, showing the loading state. */
  reload: () => void;
}

/**
 * The admin dashboard's figures. One request per read; reads again every minute while the tab is visible, and when the tab
 * comes back into view. Overlapping reads are not started.
 */
export function useAdminDashboard(pollMs = DASHBOARD_POLL_MS): AdminDashboardState {
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const hasData = useRef(false);

  const read = useCallback(() => {
    if (inFlight.current) return;
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    getAdminDashboard(ctrl.signal)
      .then((next) => {
        if (ctrl.signal.aborted) return;
        hasData.current = true;
        setData(next);
        setFailed(false);
        setStale(false);
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        if (hasData.current) setStale(true);
        else setFailed(true);
      })
      .finally(() => {
        if (inFlight.current === ctrl) inFlight.current = null;
        if (!ctrl.signal.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    read();
    const timer = setInterval(() => document.visibilityState === "visible" && read(), pollMs);
    const onVisible = () => document.visibilityState === "visible" && read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [read, pollMs]);

  const reload = useCallback(() => {
    setLoading(true);
    setFailed(false);
    read();
  }, [read]);

  return { data, loading, failed, stale, reload };
}
