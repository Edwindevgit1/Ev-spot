import { useCallback, useEffect, useState } from "react";
import { Card } from "../../../components/ui/card";
import { notify } from "../../../lib/notify";
import type { PaymentInfo } from "../../../types/sessionStatus.types";
import { onLiveNotification } from "../../../utils/liveEvents";
import { getBookings, payBooking } from "../../booking/services/booking.service";
import { DriverPayment } from "../../payment/components/DriverPayment";
import { useEnergyPay } from "../../payment/hooks/useEnergyPay";
import { listWalkIns, payWalkIn } from "../../walkin/services/walkIn.service";

/** A finished session that waits for the driver's money. */
interface Request {
  id: string;
  kind: "booking" | "walk-in";
  station: string;
  label: string;
  payment?: PaymentInfo;
  legacyDuePaise?: number;
}

const loadRequests = async (): Promise<Request[]> => {
  const [bookings, walkIns] = await Promise.all([getBookings(), listWalkIns()]);
  return [
    ...bookings
      .filter((b) => b.status === "awaiting_payment")
      .map((b): Request => ({ id: b.id, kind: "booking", station: b.stationName, label: `Booking ${b.reference} · ${b.carLabel}`, payment: b.payment, legacyDuePaise: b.energyDuePaise })),
    ...walkIns.filter((w) => w.status === "awaiting_payment").map((w): Request => ({ id: w.id, kind: "walk-in", station: w.stationName, label: `Walk-in · ${w.carLabel}`, payment: w.payment })),
  ];
};

/**
 * What stations are asking the driver to pay after charging, on bookings and walk-ins, payable from the wallet shown above it.
 * Nothing is shown when nothing is due. A new request arrives with a notice, which loads the list again.
 */
export function PaymentRequests({ balancePaise, onSettled }: { balancePaise: number | null; onSettled: () => void }) {
  const [requests, setRequests] = useState<Request[]>([]);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(() => {
    loadRequests()
      .then((list) => {
        setRequests(list);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    refresh();
    return onLiveNotification(refresh);
  }, [refresh]);

  const energyPay = useEnergyPay<{ id: string }>({
    pay: (id, expected) => (requests.find((r) => r.id === id)?.kind === "walk-in" ? payWalkIn(id, expected) : payBooking(id, expected)),
    onPaid: ({ id }) => {
      setRequests((list) => list.filter((r) => r.id !== id));
      onSettled();
      notify.success("Payment received. Your charging session is complete.");
    },
    refresh,
    onFailed: onSettled,
  });

  if (failed && requests.length === 0) {
    return (
      <p role="alert" className="text-sm text-ink-secondary">
        Payment requests could not be loaded. Your bookings show what is due.
      </p>
    );
  }
  if (requests.length === 0) return null;

  return (
    <Card role="region" aria-label="Payment requests" className="grid gap-3">
      <p className="font-semibold">Payment requests</p>
      <ul className="grid gap-3">
        {requests.map((r) => (
          <li key={r.id} className="grid gap-2">
            <div>
              <p className="text-sm font-semibold">{r.station}</p>
              <p className="text-xs text-ink-muted">{r.label}</p>
            </div>
            <DriverPayment
              sessionStatus="awaiting_payment"
              payment={r.payment}
              legacyDuePaise={r.legacyDuePaise}
              balancePaise={balancePaise}
              paying={energyPay.payingId === r.id}
              locked={energyPay.payingId !== null}
              changedFromPaise={energyPay.changedFrom[r.id]}
              insufficient={energyPay.insufficientFor === r.id}
              onPay={(shown) => energyPay.pay(r.id, shown)}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}
