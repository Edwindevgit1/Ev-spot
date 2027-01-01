import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { buttonVariants } from "../../../components/ui/button-variants";
import { Card } from "../../../components/ui/card";
import { DateRangePicker } from "../../../components/ui/date-range-picker";
import { PageHeading } from "../../../components/ui/page-heading";
import { cn } from "../../../lib/utils";
import { parseApiError } from "../../../utils/apiError";
import { formatRupees } from "../../../utils/money";
import { istDate, istDay, istTime } from "../../../utils/dates";
import { BOOKING_STATUS_LABEL, PAYMENT_STATUS_LABEL, type BookingStatus } from "../services/booking.service";
import { onLiveNotification } from "../../../utils/liveEvents";
import { getOwnerBookings, type OwnerBookingRow } from "../services/ownerBooking.service";
import { RestrictedNotice } from "../../subscription/components/OwnerAccess";
import { useOwnerAccess } from "../../subscription/hooks/useOwnerAccess";

const PAGE_SIZE = 10;

type StatusFilter = "all" | BookingStatus;
const STATUS_TABS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All bookings" },
  { value: "pending", label: "Pending" },
  { value: "confirmed", label: "Confirmed" },
  { value: "ongoing", label: "Ongoing" },
  { value: "awaiting_payment", label: "Awaiting payment" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "rejected", label: "Rejected" },
  { value: "written_off", label: "Closed by support" },
];

/** True when the owner has something to do on this booking. */
const needsAction = (b: OwnerBookingRow): boolean => b.status === "pending" || b.cancellationRequested || b.status === "confirmed" || b.status === "ongoing";

/** One line saying what is waiting on this booking, shown beside the View details button. */
const nextHint = (b: OwnerBookingRow): string => {
  if (b.cancellationRequested) return "The driver asked to cancel. Approve or reject it.";
  switch (b.status) {
    case "pending":
      return "Waiting for your answer: confirm or reject.";
    case "confirmed":
      return "Confirmed. Start charging when the customer arrives.";
    case "ongoing":
      return "Charging in progress. Complete it when it is finished.";
    case "awaiting_payment":
      return "Waiting for the driver to pay for the energy.";
    case "completed":
      return "Completed.";
    case "cancelled":
      return "Cancelled.";
    case "rejected":
      return "Rejected.";
    case "written_off":
      return "The unpaid energy was written off by EV Spot support.";
    default:
      return "";
  }
};

const selectClass = "h-10 rounded-xl border border-line bg-transparent px-3 text-sm text-ink";

/** The status as a badge. Pending stands out, because it waits for the owner. */
export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
        status === "pending" || status === "awaiting_payment"
          ? "bg-[var(--status-busy-bg)] text-[var(--status-busy)]"
          : status === "ongoing" || status === "confirmed"
            ? "bg-[var(--status-available-bg)] text-[var(--status-available)]"
            : "border border-line text-ink-secondary",
      )}
    >
      {BOOKING_STATUS_LABEL[status]}
    </span>
  );
}

/** Every booking at the owner's stations, with filters. Open one to see its details and act on it. */
export default function OwnerBookings() {
  const access = useOwnerAccess();
  /** Set when the page was opened from the profile menu, and kept while a booking is opened and closed again. */
  const location = useLocation();
  const profilePath = (location.state as { profilePath?: string } | null)?.profilePath;
  const [bookings, setBookings] = useState<OwnerBookingRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [stationId, setStationId] = useState("all");
  const [chargerId, setChargerId] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      getOwnerBookings()
        .then((b) => !cancelled && setBookings(b))
        .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    void load();
    // A new booking comes with a notice: the list is loaded again at once, so it shows without a refresh.
    const stop = onLiveNotification(() => void load());
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [status, stationId, chargerId, from, to]);

  /** Stations and chargers that appear in the bookings, for the two selects. */
  const stations = useMemo(() => [...new Map((bookings ?? []).map((b) => [b.stationId, b.stationName])).entries()], [bookings]);
  const chargers = useMemo(
    () =>
      [
        ...new Set(
          (bookings ?? [])
            .filter((b) => stationId === "all" || b.stationId === stationId)
            .map((b) => b.chargerId)
            .filter((c): c is string => !!c),
        ),
      ].sort(),
    [bookings, stationId],
  );

  const filtered = useMemo(
    () =>
      (bookings ?? []).filter((b) => {
        if (status !== "all" && b.status !== status) return false;
        if (stationId !== "all" && b.stationId !== stationId) return false;
        if (chargerId !== "all" && b.chargerId !== chargerId) return false;
        const day = istDay(b.startsAt);
        if (from && day < from) return false;
        if (to && day > to) return false;
        return true;
      }),
    [bookings, status, stationId, chargerId, from, to],
  );

  /** Bookings waiting for an answer: new requests, and late cancellation requests. */
  const pending = bookings?.filter((b) => b.status === "pending" || b.cancellationRequested).length ?? 0;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * PAGE_SIZE;
  const shown = filtered.slice(start, start + PAGE_SIZE);

  return (
    <div className="grid gap-8">
      {profilePath && (
        <Link to={profilePath} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "justify-self-start")}>
          <ArrowLeft className="size-4" aria-hidden /> Back to profile
        </Link>
      )}
      <PageHeading
        eyebrow="Station owner"
        title="Bookings"
        description={bookings ? (pending ? `${pending} waiting for your answer.` : "Nothing is waiting for your answer.") : "Charging slots booked at your stations."}
      />
      {access && !access.receiveBookings && <RestrictedNotice message="Receiving charging bookings is restricted. Your stations are hidden from drivers until you have an active subscription." />}
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}

      {bookings && bookings.length > 0 && (
        <>
          <div role="tablist" aria-label="Filter bookings by status" className="flex flex-wrap gap-2">
            {STATUS_TABS.map((t) => (
              <button
                key={t.value}
                role="tab"
                aria-selected={status === t.value}
                onClick={() => setStatus(t.value)}
                className={cn(
                  "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
                  status === t.value ? "bg-[var(--sage)] text-[var(--forest)]" : "border border-line text-ink-secondary hover:text-ink",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              aria-label="Filter by station"
              className={selectClass}
              value={stationId}
              onChange={(e) => {
                setStationId(e.target.value);
                setChargerId("all");
              }}
            >
              <option value="all">All stations</option>
              {stations.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select aria-label="Filter by charger" className={selectClass} value={chargerId} onChange={(e) => setChargerId(e.target.value)}>
              <option value="all">All chargers</option>
              {chargers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <DateRangePicker
              label="Booking dates"
              from={from}
              to={to}
              onChange={(first, last) => {
                setFrom(first);
                setTo(last);
              }}
              className="sm:col-span-2"
            />
          </div>
          <p className="text-sm text-ink-secondary">
            {filtered.length} {filtered.length === 1 ? "booking" : "bookings"}
          </p>
        </>
      )}

      {bookings && bookings.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No bookings yet. They appear here when drivers book a slot at one of your stations.</p>
        </Card>
      )}
      {bookings && bookings.length > 0 && filtered.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No bookings match these filters.</p>
        </Card>
      )}

      <ul className="grid gap-3">
        {shown.map((b) => (
          <li key={b.id}>
            <Card className="grid gap-4 !p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-mono text-sm font-semibold">{b.reference}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <BookingStatusBadge status={b.status} />
                  {b.rescheduledFrom && (
                    <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">
                      Rescheduled from {istDate(b.rescheduledFrom)}, {istTime(b.rescheduledFrom)}
                    </span>
                  )}
                  {b.cancellationRequested && <span className="rounded-full bg-[var(--status-busy-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-busy)]">Cancellation requested</span>}
                  <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">{PAYMENT_STATUS_LABEL[b.paymentStatus]}</span>
                </div>
              </div>

              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-ink-muted">Customer</dt>
                  <dd className="font-semibold">{b.customerName}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Car</dt>
                  <dd>{b.carLabel}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Station</dt>
                  <dd>{b.stationName}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Charger</dt>
                  <dd>
                    {b.chargerId ?? "—"}
                    {b.chargerType && <span className="text-ink-muted"> · {b.chargerType}</span>}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Date</dt>
                  <dd>{istDate(b.startsAt)}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Time slot</dt>
                  <dd>
                    {istTime(b.startsAt)} – {istTime(b.endsAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Amount</dt>
                  <dd>{formatRupees(b.amountPaise)}</dd>
                </div>
              </dl>

              <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className={cn("text-sm", needsAction(b) ? "font-semibold text-ink" : "text-ink-muted")}>{nextHint(b)}</p>
                <Link
                  to={APP_ROUTES.USER.OWNER_BOOKING_DETAIL.replace(":id", b.id)}
                  state={location.state}
                  aria-label={`View details of booking ${b.reference}`}
                  className={cn(buttonVariants({ variant: needsAction(b) ? "primary" : "outline", size: "md" }), "w-full justify-center sm:w-auto")}
                >
                  View details <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      {filtered.length > PAGE_SIZE && (
        <nav aria-label="Bookings pages" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-secondary">
            Showing {start + 1}–{Math.min(start + PAGE_SIZE, filtered.length)} of {filtered.length}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
              Previous
            </Button>
            <span className="px-2 text-sm text-ink-secondary" aria-current="page">
              Page {currentPage} of {pageCount}
            </span>
            <Button variant="outline" size="sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>
              Next
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}
