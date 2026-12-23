import { useCallback, useRef, useState } from "react";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";

export const AMOUNT_CHANGED_MESSAGE = "The amount has changed, so nothing was taken. Check the new amount below and pay again if it is right.";

export interface UseEnergyPayOptions<T> {
  /** Sends the payment with the amount the driver was shown. Rejects with the server's error. */
  pay: (id: string, expectedAmountPaise: number) => Promise<T>;
  /** The server confirmed the payment: show its result. Called only after the server says so. */
  onPaid: (updated: T) => void;
  /** Read the session (and so its amount and payment status) again. Called on AMOUNT_CHANGED or any other conflict, never followed by an automatic retry. */
  refresh: () => void;
  /** Called after any attempt that failed, to refresh what depends on it (the wallet). */
  onFailed?: () => void;
}

/**
 * One payment at a time per session, and never a second send for the same click. The amount sent is the amount the driver is
 * shown. After AMOUNT_CHANGED the session is read again and the driver decides; nothing is retried by itself. No success is shown
 * until the server confirms. `insufficientFor` marks a session whose payment the server refused for lack of funds, so the
 * wallet link is shown even before the balance is known.
 */
export function useEnergyPay<T extends { id: string }>(o: UseEnergyPayOptions<T>) {
  const [payingId, setPayingId] = useState<string | null>(null);
  const [changedFrom, setChangedFrom] = useState<Record<string, number>>({});
  const [insufficientFor, setInsufficientFor] = useState<string | null>(null);
  // A ref, not state: a second click in the same moment must see the lock before React has re-rendered.
  const inFlight = useRef(false);

  const pay = useCallback(
    async (id: string, displayedPaise: number) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setPayingId(id);
      setInsufficientFor(null);
      try {
        const updated = await o.pay(id, displayedPaise);
        setChangedFrom((m) => {
          const { [id]: _gone, ...rest } = m;
          return rest;
        });
        o.onPaid(updated);
      } catch (e) {
        const parsed = parseApiError(e);
        if (parsed.code === "AMOUNT_CHANGED") {
          setChangedFrom((m) => ({ ...m, [id]: displayedPaise }));
          notify.error(AMOUNT_CHANGED_MESSAGE);
          o.refresh();
        } else {
          if (parsed.code === "INSUFFICIENT_BALANCE") setInsufficientFor(id);
          notify.error(parsed.message);
          // Any other conflict (being processed, already paid, written off) means what is on screen is out of date.
          if (parsed.status === 409) o.refresh();
        }
        o.onFailed?.();
      } finally {
        inFlight.current = false;
        setPayingId(null);
      }
    },
    [o],
  );

  return { payingId, pay, changedFrom, insufficientFor };
}
