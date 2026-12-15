import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { istDateTime } from "../../modules/booking/constants/format";
import { getPaymentLedger, type LedgerEntry, type LedgerTotals, type LedgerType } from "../../modules/payment/ledger.service";
import { formatRupees } from "../../modules/wallet/services/wallet.service";
import { parseApiError } from "../../utils/apiError";
import { cn } from "../../lib/utils";

const FILTERS: { value: LedgerType | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "topup", label: "Top-ups" },
  { value: "booking", label: "Bookings & energy" },
  { value: "refund", label: "Refunds" },
  { value: "earning", label: "Owner earnings" },
  { value: "subscription", label: "Plans" },
];

const KIND_LABEL: Record<LedgerType, string> = {
  topup: "Money added",
  booking: "Booking payment",
  refund: "Refund",
  earning: "Owner earning",
  subscription: "Plan payment",
};

/** "BKG-" plus the last eight characters of the booking ID, as drivers and owners see it. */
const bookingRef = (id: string) => `BKG-${id.slice(-8).toUpperCase()}`;

/** Payments per page. The server pages by cursor, so "Previous" uses the cursors of the pages already read. */
export const LEDGER_PAGE_SIZE = 20;

const tabClass = (on: boolean) =>
  cn("h-9 rounded-full px-4 text-sm font-semibold transition-colors", on ? "bg-[var(--sage)] text-[var(--forest)]" : "border border-line text-ink-secondary hover:text-ink");

/**
 * Every payment on the platform, newest first: top-ups, booking and energy payments, refunds, owner earnings and plan
 * payments. Filter by kind, read the platform totals, and load older pages. Read only.
 */
export default function PaymentLedger() {
  const [filter, setFilter] = useState<LedgerType | "all">("all");
  const [rows, setRows] = useState<LedgerEntry[]>([]);
  const [totals, setTotals] = useState<LedgerTotals | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  // Page numbers start at 0. cursors[i] is the cursor that starts page i (null for the first page), filled in as pages are read.
  const [pageIndex, setPageIndex] = useState(0);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Only the latest request for the current filter may write to the page (a slow older one must not overwrite it).
  const latest = useRef(0);

  const load = useCallback(
    (index: number, cursor: string | null) => {
      const id = ++latest.current;
      setLoading(true);
      getPaymentLedger({ ...(filter === "all" ? {} : { type: filter }), limit: LEDGER_PAGE_SIZE, ...(cursor ? { cursor } : {}) })
        .then((page) => {
          if (id !== latest.current) return;
          setRows(page.transactions);
          setTotals(page.totals);
          setNextCursor(page.nextCursor);
          setPageIndex(index);
          setCursors((prev) => {
            const next = prev.slice(0, index + 1);
            if (page.nextCursor) next[index + 1] = page.nextCursor;
            return next;
          });
          setLoadError(null);
        })
        .catch((e) => {
          if (id === latest.current) setLoadError(parseApiError(e).message);
        })
        .finally(() => {
          if (id === latest.current) setLoading(false);
        });
    },
    [filter],
  );

  // A new filter starts again from the first page.
  useEffect(() => {
    setRows([]);
    setNextCursor(null);
    setCursors([null]);
    load(0, null);
  }, [load]);

  return (
    <section className="grid gap-4" aria-labelledby="ledger-heading">
      <div>
        <h2 id="ledger-heading" className="text-xl font-semibold">
          All transactions
        </h2>
        <p className="text-sm text-ink-muted">Every payment on the platform, newest first. Totals cover everything, not just the rows shown.</p>
      </div>

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Money in" value={totals ? formatRupees(totals.creditsPaise) : "—"} hint="Top-ups, refunds and owner earnings" />
        <Stat label="Money out" value={totals ? formatRupees(totals.debitsPaise) : "—"} hint="Bookings, energy and plans" />
        <Stat label="Top-ups" value={totals ? formatRupees(totals.topUpsPaise) : "—"} hint="Added by drivers and owners" />
        <Stat label="Owner earnings" value={totals ? formatRupees(totals.earningsPaise) : "—"} hint={`Refunds given: ${totals ? formatRupees(totals.refundsPaise) : "—"}`} />
      </dl>

      <div role="tablist" aria-label="Filter payments by kind" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f.value} role="tab" aria-selected={filter === f.value} onClick={() => setFilter(f.value)} className={tabClass(filter === f.value)}>
            {f.label}
          </button>
        ))}
      </div>

      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}
      {!loading && !loadError && rows.length === 0 && <p className="text-sm text-ink-secondary">No payments yet.</p>}

      {rows.length > 0 && (
        <Card className="!p-0">
          <ul className="divide-y divide-line" data-testid="ledger-list">
            {rows.map((t) => (
              <li key={t.id} className="flex min-h-[3.75rem] items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-tint">
                    {t.direction === "credit" ? <ArrowDownLeft className="size-4" aria-hidden /> : <ArrowUpRight className="size-4" aria-hidden />}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {KIND_LABEL[t.type]} · {t.user ? t.user.name : "Deleted account"}
                      {t.user && <span className="font-normal text-ink-muted"> ({t.user.role})</span>}
                    </p>
                    <p className="truncate text-xs text-ink-muted">
                      {t.note}
                      {t.bookingId && ` · ${bookingRef(t.bookingId)}`}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {istDateTime(t.createdAt)} · balance {formatRupees(t.balanceAfterPaise)}
                    </p>
                  </div>
                </div>
                <p className={t.direction === "credit" ? "shrink-0 font-semibold text-[var(--status-available)]" : "shrink-0 font-semibold"}>
                  {t.direction === "credit" ? "+" : "−"}
                  {formatRupees(t.amountPaise)}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(pageIndex > 0 || nextCursor) && (
        <nav aria-label="Payment pages" className="flex items-center justify-between gap-3">
          <Button variant="outline" size="sm" disabled={loading || pageIndex === 0} onClick={() => load(pageIndex - 1, cursors[pageIndex - 1] ?? null)}>
            Previous
          </Button>
          <p className="text-sm text-ink-secondary" aria-current="page">
            Page {pageIndex + 1}
          </p>
          <Button variant="outline" size="sm" disabled={loading || !nextCursor} isLoading={loading} onClick={() => load(pageIndex + 1, nextCursor)}>
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-line p-4">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="mt-1 text-xl font-semibold">{value}</dd>
      <dd className="text-xs text-ink-muted">{hint}</dd>
    </div>
  );
}
