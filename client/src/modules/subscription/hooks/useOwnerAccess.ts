import { useEffect, useState } from "react";
import { getCurrentSubscription, type OwnerAccess } from "../services/subscription.service";

/** What the signed-in owner may do. Null until loaded or if it cannot be loaded, and the actions stay off until then. */
export function useOwnerAccess(): OwnerAccess | null {
  const [access, setAccess] = useState<OwnerAccess | null>(null);
  useEffect(() => {
    let cancelled = false;
    getCurrentSubscription()
      .then((c) => {
        if (!cancelled) setAccess(c.access);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return access;
}
