import { useEffect, useState } from "react";
import { getStationOwners, getStationsForReview } from "../services/admin.service";
import { getPaymentsNeedingAttention } from "../../payment/services/payment.service";

export interface AdminAttentionCounts {
  /** Station owners waiting for approval. */
  owners: number;
  /** Stations waiting for review. */
  stations: number;
  /** Energy payments waiting on a driver, for an admin to review or write off. */
  payments: number;
}

const NONE: AdminAttentionCounts = { owners: 0, stations: 0, payments: 0 };
const POLL_MS = 60_000;

/**
 * How many things on each admin page are waiting for an admin to act. Counts drop as they are handled, because they are
 * read from the same lists the pages show. Reloads when `refreshKey` changes (the admin moved to another page) and once a
 * minute while the page is visible. A failed load counts as none, so the badges never show an error.
 */
export function useAdminAttentionCounts(refreshKey: string): AdminAttentionCounts {
  const [counts, setCounts] = useState<AdminAttentionCounts>(NONE);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [owners, stations, payments] = await Promise.allSettled([getStationOwners(), getStationsForReview("pending"), getPaymentsNeedingAttention()]);
      if (cancelled) return;
      setCounts({
        owners: owners.status === "fulfilled" ? (owners.value?.filter((o) => o.ownerStatus === "pending").length ?? 0) : 0,
        stations: stations.status === "fulfilled" ? (stations.value?.length ?? 0) : 0,
        payments: payments.status === "fulfilled" ? (payments.value?.items?.length ?? 0) : 0,
      });
    };
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refreshKey]);

  return counts;
}
