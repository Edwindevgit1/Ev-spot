import { CreditCard, Percent, SquarePen } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input, Switch } from "../../../components/ui/form";
import { PageHeading } from "../../../components/ui/page-heading";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { SubscriptionStatusBadge, type DisplayStatus } from "../../subscription/components/SubscriptionStatusBadge";
import {
  modeLabel,
  MODEL_LABEL,
  formatDate,
  formatDateTime,
  getAdminCommissions,
  getAdminOwnerSubscriptions,
  getAdminRevenue,
  type RevenueWallet,
  getAdminPayments,
  getAdminPlans,
  getAdminSummary,
  savePlanPrice,
  setPlanEnabled,
  type AdminOwnerSubscription,
  type CommissionRecord,
  type Plan,
  type PlanModel,
  type SubscriptionPayment,
  type SubscriptionStatus,
  type SubscriptionSummary,
} from "../../subscription/services/subscription.service";
import { formatRupees } from "../../../utils/money";
import { parseApiError } from "../../../utils/apiError";

type OwnerFilter = "all" | SubscriptionStatus | "cancelled" | "none";
type HistoryTab = "payments" | "commissions";

const hasTwoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/** The same rules the server enforces, so a bad value is caught before it is sent. The server still checks. */
const validate = (model: PlanModel, text: string): { value?: number; error?: string } => {
  const n = Number(text);
  if (text.trim() === "" || !Number.isFinite(n)) return { error: model === "fixed" ? "Enter the monthly amount in rupees." : "Enter the commission percentage." };
  if (model === "fixed") {
    if (n <= 0 || n > 1_000_000 || !hasTwoDecimals(n)) return { error: "Must be more than ₹0 and at most ₹10,00,000, with up to 2 decimals." };
  } else if (n <= 0 || n > 100 || !hasTwoDecimals(n)) {
    return { error: "Must be more than 0% and at most 100%, with up to 2 decimals." };
  }
  return { value: n };
};

const stored = (p: Plan) => (p.model === "fixed" ? (p.monthlyAmountPaise !== null ? String(p.monthlyAmountPaise / 100) : "") : p.commissionPercent !== null ? String(p.commissionPercent) : "");

const FILTERS: { value: OwnerFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "pending", label: "Pending" },
  { value: "expired", label: "Expired" },
  { value: "cancelled", label: "Cancelled" },
  { value: "none", label: "No plan" },
];

const paymentBadge = (status: SubscriptionPayment["status"]) =>
  cn(
    "rounded-full px-2.5 py-0.5 text-xs font-semibold",
    status === "paid"
      ? "bg-[var(--status-available-bg)] text-[var(--status-available)]"
      : status === "failed"
        ? "bg-[var(--status-offline-bg)] text-[var(--status-offline)]"
        : "bg-[var(--status-busy-bg)] text-[var(--status-busy)]",
  );
const tabClass = (on: boolean) =>
  cn("h-9 rounded-full px-4 text-sm font-semibold transition-colors", on ? "bg-[var(--sage)] text-[var(--forest)]" : "border border-line text-ink-secondary hover:text-ink");

/** Admin: set the two plans' prices, switch them on or off, and follow who is on which plan and what it earns. */
export default function AdminSubscriptions() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [summary, setSummary] = useState<SubscriptionSummary | null>(null);
  const [owners, setOwners] = useState<AdminOwnerSubscription[] | null>(null);
  const [payments, setPayments] = useState<SubscriptionPayment[] | null>(null);
  const [commissions, setCommissions] = useState<CommissionRecord[] | null>(null);
  const [revenue, setRevenue] = useState<RevenueWallet | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<OwnerFilter>("all");
  const [tab, setTab] = useState<HistoryTab>("payments");

  const load = useCallback(async () => {
    try {
      const [p, s, o, pay, c, rev] = await Promise.all([getAdminPlans(), getAdminSummary(), getAdminOwnerSubscriptions(), getAdminPayments(), getAdminCommissions(), getAdminRevenue()]);
      setPlans(p);
      setRevenue(rev);
      setSummary(s);
      setOwners(o);
      setPayments(pay);
      setCommissions(c);
      setLoadError(null);
    } catch (e) {
      setLoadError(parseApiError(e).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** Cancelled is an active fixed plan the owner cancelled, so it is shown apart from active. */
  const statusOf = (o: AdminOwnerSubscription): DisplayStatus | undefined => (o.subscription?.status === "active" && o.subscription.cancelledAt ? "cancelled" : o.subscription?.status);
  const shown = owners?.filter((o) => (filter === "all" ? true : filter === "none" ? !o.subscription : statusOf(o) === filter)) ?? null;

  return (
    <div className="grid gap-8">
      <PageHeading eyebrow="Admin" title="Subscriptions" description="Set what station owners pay, and follow the money from monthly plans and commissions." />
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}

      <section aria-label="Revenue wallet" className="grid gap-4">
        <Card className="grid gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm text-ink-muted">Revenue wallet · real money collected</p>
              <p className="text-3xl font-semibold">{revenue ? formatRupees(revenue.balancePaise) : "—"}</p>
            </div>
            <p className="text-sm text-ink-secondary">{revenue ? `${revenue.count} real subscription payments.` : ""}</p>
          </div>
          {revenue && (
            <p className="text-sm text-ink-secondary">
              Not included: simulated {formatRupees(revenue.simulated.totalPaise)} ({revenue.simulated.count}), unclassified {formatRupees(revenue.unclassified.totalPaise)} (
              {revenue.unclassified.count}). Unclassified records were made before real and simulated money were told apart.
            </p>
          )}
          {revenue && revenue.entries.length === 0 && <p className="text-sm text-ink-secondary">No subscription revenue records yet.</p>}
          {revenue && revenue.entries.length > 0 && (
            <ul className="grid gap-2">
              {revenue.entries.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
                  <div>
                    <p className="font-semibold">{e.ownerName ?? "Unknown owner"}</p>
                    <p className="text-xs text-ink-muted">
                      {MODEL_LABEL[e.planType]} · {e.kind === "initial" ? "first month" : "renewal"} · {formatDateTime(e.createdAt)} · {modeLabel(e.mode)}
                    </p>
                  </div>
                  <p className="font-semibold">{e.mode === "live" ? `+${formatRupees(e.amountPaise)}` : formatRupees(e.amountPaise)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>

      {revenue && revenue.missing.count > 0 && (
        <section aria-label="Payments missing revenue records" className="grid gap-4">
          <Card className="grid gap-3">
            <p className="font-semibold">
              Paid, but no revenue record: {formatRupees(revenue.missing.totalPaise)} ({revenue.missing.count})
            </p>
            <p className="text-sm text-ink-secondary">These payments are in none of the revenue totals.</p>
            <ul className="grid gap-2">
              {revenue.missing.payments.map((m) => (
                <li key={m.paymentId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
                  <div>
                    <p className="font-semibold">{m.ownerName ?? "Unknown owner"}</p>
                    <p className="text-xs text-ink-muted">
                      {m.kind === "initial" ? "first month" : "renewal"} · {formatDateTime(m.paidAt)} · {modeLabel(m.mode)}
                    </p>
                  </div>
                  <p className="font-semibold">{formatRupees(m.amountPaise)}</p>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Stat label="Active" value={summary ? String(summary.counts.active) : "—"} hint={summary ? `${summary.byModel.fixed} fixed · ${summary.byModel.commission} commission` : ""} />
        <Stat label="Cancelled" value={summary ? String(summary.counts.cancelled) : "—"} hint="Fixed plans running to month end" />
        <Stat label="Pending" value={summary ? String(summary.counts.pending) : "—"} hint="Chosen, not yet paid or accepted" />
        <Stat label="Expired" value={summary ? String(summary.counts.expired) : "—"} hint="Fixed months that ran out" />
        <Stat
          label="Fixed plan revenue (real)"
          value={summary ? formatRupees(summary.fixedRevenuePaise) : "—"}
          hint={
            summary
              ? `${summary.fixedPaymentCount} real payments · not included: ${formatRupees(summary.simulatedRevenuePaise)} simulated, ${formatRupees(summary.unclassifiedRevenuePaise)} unclassified`
              : ""
          }
        />
        <Stat
          label="Commission earned (real)"
          value={summary ? formatRupees(summary.commissionEarnedPaise) : "—"}
          hint={
            summary
              ? `on ${formatRupees(summary.commissionGrossPaise)} of charging, ${summary.commissionCount} sessions · not included: ${formatRupees(summary.simulatedCommissionPaise)} simulated, ${formatRupees(summary.unclassifiedCommissionPaise)} unclassified`
              : ""
          }
        />
      </section>

      <section aria-label="Plans" className="grid gap-4 md:grid-cols-2">
        {!plans && !loadError && <p className="text-sm text-ink-secondary">Loading plans…</p>}
        {plans?.map((p) => (
          <PlanEditor key={`${p.model}-${p.version}-${p.enabled}`} plan={p} onSaved={load} />
        ))}
      </section>

      <Card className="grid gap-4">
        <h2 className="text-xl">Owners and their plans</h2>
        <div role="tablist" aria-label="Filter owners by subscription status" className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button key={f.value} role="tab" aria-selected={filter === f.value} onClick={() => setFilter(f.value)} className={tabClass(filter === f.value)}>
              {f.label}
            </button>
          ))}
        </div>
        {!owners && !loadError && <p className="text-sm text-ink-secondary">Loading owners…</p>}
        {owners && owners.length === 0 && <p className="text-sm text-ink-secondary">No station owners have signed up yet.</p>}
        {owners && owners.length > 0 && shown?.length === 0 && <p className="text-sm text-ink-secondary">No owners in this group.</p>}
        <ul className="grid gap-2">
          {shown?.map((o) => (
            <li key={o.ownerId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-semibold">{o.name}</p>
                <p className="truncate text-xs text-ink-muted">{o.email}</p>
              </div>
              {o.subscription ? (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-right">
                    <p className="font-semibold">{MODEL_LABEL[o.subscription.model]}</p>
                    <p className="text-xs text-ink-muted">
                      {o.subscription.model === "fixed" ? `${formatRupees(o.subscription.pricing.monthlyAmountPaise ?? 0)} / month` : `${o.subscription.pricing.commissionPercent}% commission`}
                      {o.subscription.model === "fixed" && o.subscription.expiryDate ? ` · until ${formatDate(o.subscription.expiryDate)}` : ""}
                    </p>
                  </div>
                  <SubscriptionStatusBadge status={statusOf(o) ?? o.subscription.status} />
                </div>
              ) : (
                <span className="text-xs text-ink-muted">No plan chosen</span>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="grid gap-4">
        <div role="tablist" aria-label="Transaction history" className="flex flex-wrap gap-2">
          {(
            [
              ["payments", "Subscription payments"],
              ["commissions", "Commission transactions"],
            ] as const
          ).map(([value, label]) => (
            <button key={value} role="tab" aria-selected={tab === value} onClick={() => setTab(value)} className={tabClass(tab === value)}>
              {label}
            </button>
          ))}
        </div>
        {tab === "payments" && (
          <>
            {payments?.length === 0 && <p className="text-sm text-ink-secondary">No subscription payments yet.</p>}
            <ul className="grid gap-2">
              {payments?.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
                  <div>
                    <p className="font-semibold">
                      {p.ownerName ?? "Owner"} · {formatRupees(p.amountPaise)} · {p.kind === "renewal" ? "Renewal" : "New"}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {formatDateTime(p.paidAt ?? p.createdAt)} · {p.providerOrderId} · {modeLabel(p.mode)}
                      {p.failureReason ? ` · ${p.failureReason}` : ""}
                    </p>
                  </div>
                  <span className={paymentBadge(p.status)}>{p.status === "paid" ? "Paid" : p.status === "failed" ? "Failed" : "Awaiting payment"}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === "commissions" && (
          <>
            {commissions?.length === 0 && (
              <p className="text-sm text-ink-secondary">No commission has been earned yet. It is recorded when a driver pays for a completed session at a commission-plan owner's station.</p>
            )}
            <ul className="grid gap-2">
              {commissions?.map((c) => (
                <li key={c.id} className="grid gap-1 rounded-xl border border-line p-3 text-sm sm:grid-cols-[1fr_auto] sm:items-center">
                  <div>
                    <p className="font-semibold">
                      {c.ownerName ?? "Owner"} · BKG-{c.bookingId.slice(-8).toUpperCase()}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {formatDateTime(c.createdAt)} · {formatRupees(c.grossPaise)} paid × {c.commissionPercent}% · {modeLabel(c.mode)}
                      {c.refundedPaise > 0 ? ` · ${formatRupees(c.refundedPaise)} refunded (${c.status === "reversed" ? "reversed" : "adjusted"})` : ""}
                      {c.settlement === "pending_owner_credit" ? " · owner credit pending" : ""}
                    </p>
                  </div>
                  <p className="text-right">
                    <span className="font-semibold">{formatRupees(c.commissionPaise)}</span>
                    <span className="block text-xs text-ink-muted">Owner got {formatRupees(c.ownerNetPaise)}</span>
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="!p-4">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
    </Card>
  );
}

/** One plan as it stands, with an Edit button. Its price and availability are changed in a popup and saved together. */
function PlanEditor({ plan, onSaved }: { plan: Plan; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(stored(plan));
  const [enabled, setEnabled] = useState(plan.enabled);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isFixed = plan.model === "fixed";
  const id = `plan-${plan.model}`;
  const priceChanged = text.trim() !== stored(plan);
  const unchanged = !priceChanged && enabled === plan.enabled;
  /** A plan with no price cannot be offered. */
  const unpriced = stored(plan) === "" && !!validate(plan.model, text).error;
  const price = stored(plan) === "" ? "Not set" : isFixed ? `${formatRupees(plan.monthlyAmountPaise ?? 0)} / month` : `${plan.commissionPercent}%`;

  const open = () => {
    setText(stored(plan));
    setEnabled(plan.enabled);
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    if (unchanged) return;
    const check = validate(plan.model, text);
    if (priceChanged && check.error) return setError(check.error);
    setError(null);
    setSaving(true);
    let priceSaved = false;
    try {
      if (priceChanged) {
        await savePlanPrice(plan.model, isFixed ? { monthlyAmountRupees: check.value } : { commissionPercent: check.value });
        priceSaved = true;
        notify.success("Price saved. Owners who already agreed to a price keep it.");
      }
      if (enabled !== plan.enabled) {
        await setPlanEnabled(plan.model, enabled);
        notify.success(enabled ? "Plan enabled. Owners can now choose it." : "Plan disabled. No new owners can choose it.");
      }
      setEditing(false);
      await onSaved();
    } catch (e) {
      const parsed = parseApiError(e);
      const message = Object.values(parsed.errors ?? {})[0] ?? parsed.message;
      // With the price already saved, what is left is the switch: say so, and show the plan as it now is.
      if (priceSaved) {
        notify.error(message);
        setEditing(false);
        await onSaved();
      } else setError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="flex flex-col gap-4">
      {/* One line: the title takes what is left and wraps inside it, so the status and Edit stay beside it. */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-primary text-on-primary sm:grid" aria-hidden>
            {isFixed ? <CreditCard className="size-5" /> : <Percent className="size-5" />}
          </span>
          <div className="min-w-0">
            <h2 className="text-xl">{MODEL_LABEL[plan.model]}</h2>
            <p className="text-xs text-ink-muted">Price version {plan.version}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <SubscriptionStatusBadge status={plan.enabled ? "active" : "disabled"} />
          <Button variant="ghost" size="icon" onClick={open} aria-label={`Edit ${MODEL_LABEL[plan.model]}`} title="Edit plan">
            <SquarePen className="size-5" aria-hidden />
          </Button>
        </div>
      </div>

      <p className="text-sm text-ink-secondary">
        {isFixed ? "Owners pay this amount each month and pay no commission on charging payments." : "Owners pay no monthly fee. The platform keeps this percentage of each paid charging transaction."}
      </p>

      <dl className="mt-auto flex items-baseline justify-between gap-3 border-t border-line pt-4">
        <dt className="text-sm font-semibold">{isFixed ? "Monthly amount" : "Commission"}</dt>
        <dd className="whitespace-nowrap text-xl font-semibold">{price}</dd>
      </dl>

      <ConfirmDialog
        open={editing}
        title={`Edit ${MODEL_LABEL[plan.model].toLowerCase()}`}
        confirmLabel="Save"
        busy={saving}
        confirmDisabled={unchanged}
        onConfirm={save}
        onCancel={() => setEditing(false)}
      >
        <label htmlFor={id} className="text-sm font-semibold">
          {isFixed ? "Monthly amount (₹)" : "Commission (%)"}
        </label>
        <Input
          id={id}
          inputMode="decimal"
          value={text}
          error={!!error}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => {
            setText(e.target.value.replace(/[^\d.]/g, ""));
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
          }}
          placeholder={isFixed ? "e.g. 999" : "e.g. 10"}
        />
        {error && (
          <p id={`${id}-error`} role="alert" className="text-xs text-[var(--status-offline)]">
            {error}
          </p>
        )}
        <div className="mt-2 border-t border-line pt-4">
          <Switch
            checked={enabled}
            disabled={saving || (!enabled && unpriced)}
            onChange={setEnabled}
            label={enabled ? "Available to owners" : "Disabled"}
            description={
              unpriced && !enabled
                ? "Enter a price first to enable this plan."
                : enabled
                  ? "Turn off to stop new owners from choosing it. Owners already on it keep it."
                  : "Turn on to let owners choose it."
            }
          />
        </div>
      </ConfirmDialog>
    </Card>
  );
}
