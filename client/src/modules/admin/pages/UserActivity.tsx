import { useEffect, useState } from "react";
import { Card } from "../../../components/ui/card";
import { cn } from "../../../lib/utils";
import { getUserBookings, getUserCars, getUserTransactions, type AdminUserCar, type AdminUserTransactions } from "../services/admin.service";
import { BOOKING_STATUS_LABEL as BOOKING_STATUS, PAYMENT_STATUS_LABEL, type Booking } from "../../booking/services/booking.service";
import { formatRupees } from "../../../utils/money";
import { type WalletTransaction } from "../../wallet/services/wallet.service";
import { parseApiError } from "../../../utils/apiError";

type Tab = "cars" | "bookings" | "transactions";

const TABS: { value: Tab; label: string }[] = [
  { value: "cars", label: "View cars" },
  { value: "bookings", label: "View bookings" },
  { value: "transactions", label: "View transactions" },
];

const DAY: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" };
const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" };
const DATE_TIME: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" };

const TXN_TYPE: Record<WalletTransaction["type"], string> = { topup: "Top-up", booking: "Booking payment", refund: "Refund", earning: "Booking earnings" };

/** "BKG-" plus the last eight characters of the booking ID, as the driver sees it. */
const bookingRef = (id: string) => `BKG-${id.slice(-8).toUpperCase()}`;

/** A driver's registered cars, bookings and wallet transactions. Read only. Each tab loads when opened. */
export function UserActivity({ userId }: { userId: string }) {
  const [tab, setTab] = useState<Tab>("cars");
  const [cars, setCars] = useState<AdminUserCar[] | null>(null);
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [wallet, setWallet] = useState<AdminUserTransactions | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    const onError = (e: unknown) => !cancelled && setError(parseApiError(e).message);
    if (tab === "cars")
      getUserCars(userId)
        .then((c) => !cancelled && setCars(c))
        .catch(onError);
    if (tab === "bookings")
      getUserBookings(userId)
        .then((b) => !cancelled && setBookings(b))
        .catch(onError);
    if (tab === "transactions")
      getUserTransactions(userId)
        .then((w) => !cancelled && setWallet(w))
        .catch(onError);
    return () => {
      cancelled = true;
    };
  }, [tab, userId]);

  return (
    <Card className="grid gap-5">
      <div role="tablist" aria-label="Driver activity" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => setTab(t.value)}
            className={cn(
              "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
              tab === t.value ? "bg-[var(--sage)] text-[var(--forest)]" : "border border-line text-ink-secondary hover:text-ink",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="text-sm text-ink-secondary">
          {error}
        </p>
      )}

      {tab === "cars" && <CarsView cars={cars} />}
      {tab === "bookings" && <BookingsView bookings={bookings} />}
      {tab === "transactions" && <TransactionsView wallet={wallet} />}
    </Card>
  );
}

function CarsView({ cars }: { cars: AdminUserCar[] | null }) {
  if (!cars)
    return (
      <p role="status" className="text-sm text-ink-secondary">
        Loading cars…
      </p>
    );
  if (cars.length === 0) return <p className="text-sm text-ink-secondary">No cars registered.</p>;
  return (
    <ul className="grid gap-3">
      {cars.map((c) => (
        <li key={c.id} className="grid gap-1 rounded-xl border border-line p-4">
          <p className="font-semibold">{c.nickname}</p>
          <p className="font-mono text-sm text-ink-secondary">{c.registrationNumber ?? "No registration number"}</p>
          <p className="text-sm text-ink-muted">
            {c.connectorType}
            {c.batteryKwh !== undefined && ` · ${c.batteryKwh} kWh battery`}
          </p>
        </li>
      ))}
    </ul>
  );
}

function BookingsView({ bookings }: { bookings: Booking[] | null }) {
  if (!bookings)
    return (
      <p role="status" className="text-sm text-ink-secondary">
        Loading bookings…
      </p>
    );
  if (bookings.length === 0) return <p className="text-sm text-ink-secondary">No bookings yet.</p>;
  const paid = bookings.reduce((sum, b) => sum + b.amountPaise - b.refundedPaise, 0);
  return (
    <div className="grid gap-4">
      <p className="text-sm text-ink-secondary">
        {bookings.length} {bookings.length === 1 ? "booking" : "bookings"} · {formatRupees(paid)} paid and not refunded
      </p>
      <ul className="grid gap-3">
        {bookings.map((b) => (
          <li key={b.id} className="grid gap-2 rounded-xl border border-line p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-xs text-ink-muted">{b.reference}</p>
                <p className="truncate font-semibold">{b.stationName}</p>
                <p className="truncate text-sm text-ink-secondary">{b.carLabel}</p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-semibold">
                <span className="rounded-full border border-line px-2.5 py-0.5">{BOOKING_STATUS[b.status]}</span>
                <span className="rounded-full border border-line px-2.5 py-0.5">{PAYMENT_STATUS_LABEL[b.paymentStatus]}</span>
              </div>
            </div>
            <p className="text-sm text-ink-secondary">
              {new Date(b.startsAt).toLocaleDateString("en-IN", DAY)}, {new Date(b.startsAt).toLocaleTimeString("en-IN", TIME)} – {new Date(b.endsAt).toLocaleTimeString("en-IN", TIME)}
              {" · "}
              {b.energyKwh} kWh · {formatRupees(b.amountPaise)}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TransactionsView({ wallet }: { wallet: AdminUserTransactions | null }) {
  if (!wallet)
    return (
      <p role="status" className="text-sm text-ink-secondary">
        Loading transactions…
      </p>
    );
  return (
    <div className="grid gap-5">
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-line p-3">
          <dt className="text-ink-muted">Balance</dt>
          <dd className="text-lg font-semibold">{formatRupees(wallet.balancePaise)}</dd>
        </div>
        <div className="rounded-xl border border-line p-3">
          <dt className="text-ink-muted">Total credits</dt>
          <dd className="text-lg font-semibold">{formatRupees(wallet.totals.creditsPaise)}</dd>
        </div>
        <div className="rounded-xl border border-line p-3">
          <dt className="text-ink-muted">Total debits</dt>
          <dd className="text-lg font-semibold">{formatRupees(wallet.totals.debitsPaise)}</dd>
        </div>
        <div className="rounded-xl border border-line p-3">
          <dt className="text-ink-muted">Refunds</dt>
          <dd className="text-lg font-semibold">{formatRupees(wallet.totals.refundsPaise)}</dd>
        </div>
      </dl>

      {wallet.transactions.length === 0 ? (
        <p className="text-sm text-ink-secondary">No payment activity yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {wallet.transactions.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{TXN_TYPE[t.type]}</p>
                <p className="text-xs text-ink-muted">
                  {new Date(t.createdAt).toLocaleString("en-IN", DATE_TIME)}
                  {t.bookingId && ` · ${bookingRef(t.bookingId)}`}
                  {` · balance after ${formatRupees(t.balanceAfterPaise)}`}
                </p>
              </div>
              <p className={cn("shrink-0 font-semibold", t.direction === "credit" && "text-[var(--status-available)]")}>
                {t.direction === "credit" ? "+" : "−"}
                {formatRupees(t.amountPaise)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
