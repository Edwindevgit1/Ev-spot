import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { onLiveNotification } from "../../../utils/liveEvents";
import { onPlanChanged } from "../planEvents";
import { getCurrentSubscription } from "../services/subscription.service";

/**
 * Whether a station owner has no live plan, so the menu can point them to the plans. Asked again on every page change, after
 * an action on the plan page and when a notice arrives. False until known, and the last answer stays if a load fails.
 */
export function useNeedsPlan(enabled: boolean): boolean {
  const [needsPlan, setNeedsPlan] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () =>
      getCurrentSubscription()
        .then((c) => !cancelled && setNeedsPlan(!c.access.showOnMap))
        .catch(() => undefined);
    void load();
    const stopNotices = onLiveNotification(() => void load());
    const stopChanges = onPlanChanged(() => void load());
    return () => {
      cancelled = true;
      stopNotices();
      stopChanges();
    };
  }, [enabled, pathname]);

  return enabled && needsPlan;
}
