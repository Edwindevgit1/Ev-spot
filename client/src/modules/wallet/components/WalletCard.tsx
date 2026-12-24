import { ArrowDownLeft, ArrowUpRight, Info, Plus, Wallet } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { Input } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { formatRupees } from "../../../utils/money";
import { payWithRazorpay } from "../services/razorpay";
import {
  confirmTopUp,
  getOwnerWallet,
  getTopUpOptions,
  getWallet,
  startTopUp,
  topUpOwnerWallet,
  topUpWallet,
  type TopUpOptions,
  type WalletInfo,
  type WalletTransaction,
} from "../services/wallet.service";

const QUICK_AMOUNTS = [100, 200, 500];
const DATE_TIME: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" };

/** "BKG-" plus the last eight characters of the booking ID, as drivers and owners see it. */
const bookingRef = (id: string) => `BKG-${id.slice(-8).toUpperCase()}`;

/**
 * A wallet. A driver's wallet pays for bookings: balance, credits, debits, adding money and refunds.
 * A station owner's wallet holds what they earn from bookings, and pays for their plan.
 */
export function WalletCard({
  variant = "driver",
  due,
}: {
  variant?: "driver" | "owner";
  /** Shown above the balance: what waits to be paid from this wallet. Given the balance, and how to read the wallet again. */
  due?: (balancePaise: number | null, reload: () => void) => ReactNode;
}) {
  const isOwner = variant === "owner";
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  /** Adding money through Razorpay. Null until known; the rest of the wallet does not wait for it. */
  const [topUps, setTopUps] = useState<TopUpOptions | null>(null);

  const load = () => (isOwner ? getOwnerWallet() : getWallet()).then(setWallet).catch((e) => setLoadError(parseApiError(e).message));

  useEffect(() => {
    load();
    getTopUpOptions()
      .then(setTopUps)
      .catch(() => setTopUps({ enabled: false, testMode: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner]);

  const addMoney = async (rupees: number) => {
    setBusy(true);
    try {
      if (topUps?.enabled) {
        const order = await startTopUp(rupees);
        const paid = await payWithRazorpay(order);
        // Closed without paying: nothing was taken, so there is nothing to say.
        if (!paid) return;
        // Paid. If the report does not get through, the payment service finds the payment by itself.
        const credited = await confirmTopUp(order.id, paid).catch(() => false);
        if (credited) notify.success(`${formatRupees(order.amountPaise)} added to your wallet.`);
        else notify.success("Payment received. The money will be in your wallet in a few minutes.");
      } else {
        await (isOwner ? topUpOwnerWallet(rupees) : topUpWallet(rupees));
        notify.success(`${formatRupees(rupees * 100)} added to your wallet.`);
      }
      setAmount("");
      await load();
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  // Not before Razorpay's part is known, so that nobody is offered test money for a moment.
  const canAdd = !!topUps && (topUps.enabled || !!wallet?.topUpEnabled);
  const typed = Number(amount);
  const typedValid = amount.trim() !== "" && Number.isInteger(typed) && typed >= 10 && typed <= 10000;

  return (
    <div className="grid gap-5">
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}

      {due?.(wallet?.balancePaise ?? null, load)}

      <Card className="grid gap-5">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-accent-tint text-ink-secondary">
            <Wallet className="size-5" aria-hidden />
          </span>
          <div>
            <p className="text-sm text-ink-muted">{isOwner ? "Earnings balance" : "Wallet balance"}</p>
            <p className="text-3xl font-semibold" aria-live="polite">
              {wallet ? formatRupees(wallet.balancePaise) : "—"}
            </p>
          </div>
        </div>

        {isOwner ? (
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-line p-4">
              <dt className="flex items-center gap-2 text-sm text-ink-muted">
                <ArrowDownLeft className="size-4" aria-hidden /> Total earnings
              </dt>
              <dd className="mt-1 text-xl font-semibold text-[var(--status-available)]">{wallet ? formatRupees(wallet.totals.earningsPaise) : "—"}</dd>
              <dd className="text-xs text-ink-muted">Booking fees and energy sold</dd>
            </div>
            <div className="rounded-xl border border-line p-4">
              <dt className="flex items-center gap-2 text-sm text-ink-muted">
                <ArrowUpRight className="size-4" aria-hidden /> Total withdrawn
              </dt>
              <dd className="mt-1 text-xl font-semibold">{wallet ? formatRupees(wallet.totals.debitsPaise) : "—"}</dd>
              <dd className="text-xs text-ink-muted">Withdrawals are not available yet</dd>
            </div>
          </dl>
        ) : (
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-line p-4">
              <dt className="flex items-center gap-2 text-sm text-ink-muted">
                <ArrowDownLeft className="size-4" aria-hidden /> Total credits
              </dt>
              <dd className="mt-1 text-xl font-semibold text-[var(--status-available)]">{wallet ? formatRupees(wallet.totals.creditsPaise) : "—"}</dd>
              <dd className="text-xs text-ink-muted">{wallet ? `Added ${formatRupees(wallet.totals.topUpsPaise)} · refunded ${formatRupees(wallet.totals.refundsPaise)}` : ""}</dd>
            </div>
            <div className="rounded-xl border border-line p-4">
              <dt className="flex items-center gap-2 text-sm text-ink-muted">
                <ArrowUpRight className="size-4" aria-hidden /> Total debits
              </dt>
              <dd className="mt-1 text-xl font-semibold">{wallet ? formatRupees(wallet.totals.debitsPaise) : "—"}</dd>
              <dd className="text-xs text-ink-muted">Booking fees and energy used</dd>
            </div>
          </dl>
        )}

        {isOwner && (
          <p className="flex items-start gap-2 rounded-xl bg-accent-tint p-3 text-sm text-ink-secondary">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            You are paid when a charging session is completed (the booking fee plus the energy used), or when a late cancellation is not approved (the booking fee).{" "}
            <Link to={APP_ROUTES.USER.OWNER_BOOKINGS} className="font-semibold underline">
              See bookings
            </Link>
          </p>
        )}

        {!isOwner && wallet && topUps && !canAdd && (
          <p className="flex items-start gap-2 rounded-xl bg-accent-tint p-3 text-sm text-ink-secondary">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> Adding money is not available yet. Your wallet pays the booking fee, and then the energy you use after charging.
          </p>
        )}

        {wallet && canAdd && (
          <div className="grid gap-3">
            <p className="text-sm font-semibold">Add money</p>
            <div className="flex flex-wrap gap-2">
              {QUICK_AMOUNTS.map((r) => (
                <Button key={r} variant="outline" size="sm" disabled={busy} onClick={() => addMoney(r)}>
                  + ₹{r}
                </Button>
              ))}
            </div>
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (typedValid) addMoney(typed);
              }}
            >
              <div className="min-w-[10rem] flex-1">
                <label htmlFor="topup-amount" className="mb-1 block text-xs text-ink-muted">
                  Other amount (₹10 to ₹10,000)
                </label>
                <Input id="topup-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} placeholder="e.g. 300" />
              </div>
              <Button type="submit" leftIcon={<Plus className="size-4" />} disabled={!typedValid || busy} isLoading={busy}>
                Add money
              </Button>
            </form>
            <p className="text-xs text-ink-muted">
              {!topUps?.enabled
                ? "Test mode: money is added straight away, with no payment taken."
                : topUps.testMode
                  ? "You pay in Razorpay's window. Test mode: use one of Razorpay's test cards, no real money is taken."
                  : "You pay in Razorpay's window. EV Spot never sees your card or UPI details."}
            </p>
          </div>
        )}
      </Card>

      {!isOwner && (
        <Card className="grid gap-3">
          <p className="font-semibold">Refund history</p>
          {wallet && wallet.refunds.length === 0 && <p className="text-sm text-ink-secondary">No refunds yet. A cancelled or rejected booking, and any energy you do not use, is refunded here.</p>}
          {wallet && wallet.refunds.length > 0 && <TransactionList items={wallet.refunds} label="Refund history" />}
        </Card>
      )}

      <Card className="grid gap-3">
        <p className="font-semibold">{isOwner ? "Earnings history" : "Transaction history"}</p>
        <p className="text-xs text-ink-muted">Your latest 50 transactions.</p>
        {wallet && wallet.transactions.length === 0 && <p className="text-sm text-ink-secondary">{isOwner ? "No earnings yet." : "No money in or out yet."}</p>}
        {wallet && wallet.transactions.length > 0 && <TransactionList items={wallet.transactions} label={isOwner ? "Earnings history" : "Transaction history"} />}
      </Card>
    </div>
  );
}

/**
 * One row per transaction: what it was, when, the booking it belongs to, the balance after it, and the amount in or out.
 * Exactly ten rows show; the rest scroll inside the list.
 */
function TransactionList({ items, label }: { items: WalletTransaction[]; label: string }) {
  return (
    <div className="max-h-[37.5rem] overflow-y-auto pr-1" role="region" aria-label={label} tabIndex={0}>
      <ul className="divide-y divide-line">
        {items.map((t) => (
          <li key={t.id} className="flex min-h-[3.75rem] items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-tint">
                {t.direction === "credit" ? <ArrowDownLeft className="size-4" aria-hidden /> : <ArrowUpRight className="size-4" aria-hidden />}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{t.note}</p>
                <p className="text-xs text-ink-muted">
                  {new Date(t.createdAt).toLocaleString("en-IN", DATE_TIME)}
                  {t.bookingId && ` · ${bookingRef(t.bookingId)}`}
                  {` · balance ${formatRupees(t.balanceAfterPaise)}`}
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
    </div>
  );
}
