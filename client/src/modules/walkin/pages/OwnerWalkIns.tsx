import { ArrowRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { buttonVariants } from "../../../components/ui/button-variants";
import { Card } from "../../../components/ui/card";
import { DateRangePicker } from "../../../components/ui/date-range-picker";
import { PageHeading } from "../../../components/ui/page-heading";
import { cn } from "../../../lib/utils";
import { parseApiError } from "../../../utils/apiError";
import { istDate, istDay, istTime } from "../../../utils/dates";
import { RestrictedNotice } from "../../subscription/components/OwnerAccess";
import { useOwnerAccess } from "../../subscription/hooks/useOwnerAccess";
import { formatRupees } from "../../../utils/money";
import { WALK_IN_STATUS_LABEL, type OwnerWalkInRow, type WalkInStatus } from "../constants/walkIn.types";
import { onLiveNotification } from "../../../utils/liveEvents";
import { listOwnerWalkIns } from "../services/ownerWalkIn.service";
import { queueLabel } from "../utils/queue";

const PAGE_SIZE = 10;

type StatusFilter = "all" | WalkInStatus;
const STATUS_TABS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All walk-ins" },
  { value: "requested", label: "Waiting for a charger" },
  { value: "accepted", label: "Reserved" },
  { value: "charging", label: "Charging" },
  { value: "awaiting_payment", label: "Awaiting payment" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "rejected", label: "Declined" },
  { value: "written_off", label: "Closed by support" },
];

/** True when the owner has something to do on this walk-in. */
const needsAction = (w: OwnerWalkInRow): boolean => w.status === "requested" || w.status === "accepted" || w.status === "charging";

/** One line saying what is waiting on this walk-in, shown beside the View details button. */
const nextHint = (w: OwnerWalkInRow): string => {
  switch (w.status) {
    case "requested":
      return (w.queuePosition ?? 1) > 1 ? `${queueLabel(w.queuePosition!)}: answer the earlier request first.` : "Next in line. Waiting for your answer: reserve a charger or cancel the request.";
    case "accepted":
      return "Charger reserved. Enter the battery levels and start charging.";
    case "charging":
      return "Charging in progress. Complete it when it is finished.";
    case "awaiting_payment":
      return "Waiting for the driver to pay for the energy.";
    case "completed":
      return "Completed.";
    case "cancelled":
      return "Cancelled.";
    case "rejected":
      return "Declined.";
    case "written_off":
      return "The unpaid energy was written off by EV Spot support.";
    default:
      return "";
  }
};

const selectClass = "h-10 rounded-xl border border-line bg-transparent px-3 text-sm text-ink";

/** The status as a badge. Waiting ones stand out, because they wait for the owner. */
export function WalkInStatusBadge({ status }: { status: WalkInStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
        status === "requested" || status === "awaiting_payment"
          ? "bg-[var(--status-busy-bg)] text-[var(--status-busy)]"
          : status === "charging" || status === "accepted"
            ? "bg-[var(--status-available-bg)] text-[var(--status-available)]"
            : "border border-line text-ink-secondary",
      )}
    >
      {WALK_IN_STATUS_LABEL[status]}
    </span>
  );
}

/** Every walk-in asked of the owner's stations, with filters. Open one to see its details and act on it. */
export default function OwnerWalkIns() {
  const access = useOwnerAccess();
  const [walkIns, setWalkIns] = useState<OwnerWalkInRow[] | null>(null);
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
      listOwnerWalkIns()
        .then((list) => !cancelled && setWalkIns(list))
        .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    void load();
    // A new walk-in comes with a notice: the list is loaded again at once, so it shows without a refresh.
    const stop = onLiveNotification(() => void load());
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [status, stationId, chargerId, from, to]);

  /** Stations and chargers that appear in the walk-ins, for the two selects. */
  const stations = useMemo(() => [...new Map((walkIns ?? []).map((w) => [w.stationId, w.stationName])).entries()], [walkIns]);
  const chargers = useMemo(
    () =>
      [
        ...new Set(
          (walkIns ?? [])
            .filter((w) => stationId === "all" || w.stationId === stationId)
            .map((w) => w.chargerId)
            .filter((c): c is string => !!c),
        ),
      ].sort(),
    [walkIns, stationId],
  );

  const filtered = useMemo(() => {
    const matching = (walkIns ?? []).filter((w) => {
      if (status !== "all" && w.status !== status) return false;
      if (stationId !== "all" && w.stationId !== stationId) return false;
      if (chargerId !== "all" && w.chargerId !== chargerId) return false;
      const day = istDay(w.requestedAt);
      if (from && day < from) return false;
      if (to && day > to) return false;
      return true;
    });
    // Those waiting are served in the order they asked, so that tab reads oldest first.
    return status === "requested" ? matching.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt)) : matching;
  }, [walkIns, status, stationId, chargerId, from, to]);

  /** Walk-ins waiting for an answer from the owner. */
  const waiting = walkIns?.filter((w) => w.status === "requested").length ?? 0;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * PAGE_SIZE;
  const shown = filtered.slice(start, start + PAGE_SIZE);

  return (
    <div className="grid gap-8">
      <PageHeading
        eyebrow="Station owner"
        title="Walk-ins"
        description={walkIns ? (waiting ? `${waiting} waiting for your answer.` : "Nothing is waiting for your answer.") : "Drivers who came to charge without a booking."}
      />
      {access && !access.receiveBookings && <RestrictedNotice message="Receiving walk-ins is restricted. Your stations are hidden from drivers until you have an active subscription." />}
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}

      {walkIns && walkIns.length > 0 && (
        <>
          <div role="tablist" aria-label="Filter walk-ins by status" className="flex flex-wrap gap-2">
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
              label="Walk-in dates"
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
            {filtered.length} {filtered.length === 1 ? "walk-in" : "walk-ins"}
          </p>
        </>
      )}

      {walkIns && walkIns.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No walk-ins yet. They appear here when drivers ask for a charger at one of your stations.</p>
        </Card>
      )}
      {walkIns && walkIns.length > 0 && filtered.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No walk-ins match these filters.</p>
        </Card>
      )}

      <ul className="grid gap-3">
        {shown.map((w) => (
          <li key={w.id}>
            <Card className="grid gap-4 !p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-mono text-sm font-semibold">{w.reference}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <WalkInStatusBadge status={w.status} />
                </div>
              </div>

              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-ink-muted">Car</dt>
                  <dd>{w.carLabel}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Station</dt>
                  <dd>{w.stationName}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Charger</dt>
                  <dd>{w.chargerId ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Asked</dt>
                  <dd>
                    {istDate(w.requestedAt)}, {istTime(w.requestedAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Energy delivered</dt>
                  <dd>{w.consumedKwh !== undefined ? `${w.consumedKwh} kWh` : "—"}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Charging cost</dt>
                  <dd>{w.consumedPaise !== undefined ? formatRupees(w.consumedPaise) : "—"}</dd>
                </div>
              </dl>

              <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className={cn("text-sm", needsAction(w) ? "font-semibold text-ink" : "text-ink-muted")}>{nextHint(w)}</p>
                <Link
                  to={APP_ROUTES.USER.OWNER_WALK_IN_DETAIL.replace(":id", w.id)}
                  aria-label={`View details of walk-in ${w.reference}`}
                  className={cn(buttonVariants({ variant: needsAction(w) ? "primary" : "outline", size: "md" }), "w-full justify-center sm:w-auto")}
                >
                  View details <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      {filtered.length > PAGE_SIZE && (
        <nav aria-label="Walk-ins pages" className="flex flex-wrap items-center justify-between gap-3">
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
