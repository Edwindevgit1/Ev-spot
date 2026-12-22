import { useEffect, useState } from "react";
import { onLiveNotification } from "../../../utils/liveEvents";
import { getOwnerBookings } from "../services/ownerBooking.service";

const POLL_MS = 60_000;

/**
 * How many bookings at the owner's stations are waiting for the owner to confirm or reject them.
 * Refreshes at once when a notice arrives, and once a minute while the page is visible. A failed load counts as none, so the badge never shows an error.
 */
export function usePendingBookingCount(enabled: boolean): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () =>
      getOwnerBookings()
        .then((rows) => !cancelled && setCount(rows.filter((b) => b.status === "pending").length))
        .catch(() => !cancelled && setCount(0));
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    // A new booking or walk-in comes with a notice: count again at once.
    const stop = onLiveNotification(() => void load());
    return () => {
      cancelled = true;
      clearInterval(timer);
      stop();
    };
  }, [enabled]);

  return enabled ? count : 0;
}
