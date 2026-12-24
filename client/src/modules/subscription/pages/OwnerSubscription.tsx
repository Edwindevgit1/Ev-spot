import { CalendarClock, Check, CreditCard, Info, Percent, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Checkbox } from "../../../components/ui/form";
import { PageHeading } from "../../../components/ui/page-heading";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { parseApiError } from "../../../utils/apiError";
import { formatRupees } from "../../../utils/money";
import { getOwnerWallet } from "../../wallet/services/wallet.service";
import { OwnerAccessCard } from "../components/OwnerAccess";
import { SubscriptionStatusBadge } from "../components/SubscriptionStatusBadge";
import {
  MODEL_LABEL,
  acceptCommission,
  cancelSubscription,
  formatDate,
  formatDateTime,
  getCurrentSubscription,
  getOwnerCommissions,
  getOwnerPlans,
  getSubscriptionHistory,
  selectPlan,
  payFixedFromWallet,
  renewFromWallet,
  type CommissionRecord,
  type CurrentSubscription,
  type Plan,
  type PlanModel,
  type Subscription,
  type SubscriptionPayment,
} from "../services/subscription.service";
import { announcePlanChanged } from "../planEvents";

type Flow = { step: "confirm"; model: PlanModel };
type HistoryTab = "payments" | "commissions";

const planPrice = (s: Subscription) => (s.model === "fixed" ? `${formatRupees(s.pricing.monthlyAmountPaise ?? 0)} / month` : `${s.pricing.commissionPercent}% commission`);

/** A station owner's subscription: the plans on offer, the plan they are on, their payments and commission deductions. */
export default function OwnerSubscription() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [current, setCurrent] = useState<CurrentSubscription | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  /** The owner's wallet balance in paise. Plans are paid from it. Null until loaded. */
  const [walletPaise, setWalletPaise] = useState<number | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<HistoryTab>("payments");
  const [payments, setPayments] = useState<SubscriptionPayment[] | null>(null);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [commissions, setCommissions] = useState<CommissionRecord[] | null>(null);
  const [totals, setTotals] = useState<{ grossPaise: number; commissionPaise: number; ownerNetPaise: number; count: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, h, c, w] = await Promise.all([getOwnerPlans(), getSubscriptionHistory(), getOwnerCommissions(), getOwnerWallet()]);
      setWalletPaise(w.balancePaise);
      setPlans(p.plans);
      setCurrent(p.current);
      setPayments(h.payments);
      setSubs(h.subscriptions);
      setCommissions(c.commissions);
      setTotals(c.totals);
      setLoadError(null);
    } catch (e) {
      setLoadError(parseApiError(e).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** Only the plan state, after a payment or an action. */
  const refresh = async () => {
    await load();
    setCurrent(await getCurrentSubscription());
    announcePlanChanged();
  };

  const open = (model: PlanModel) => {
    setAccepted(false);
    setFlow({ step: "confirm", model });
  };

  const confirmChoice = async () => {
    if (flow?.step !== "confirm") return;
    setBusy(true);
    try {
      const sub = await selectPlan(flow.model);
      if (flow.model === "commission") {
        await acceptCommission(sub.id);
        notify.success("Commission plan activated.");
        setFlow(null);
        await refresh();
      } else {
        // Paid from the owner's wallet. The plan activates at once.
        await payFixedFromWallet(sub.id);
        notify.success("Paid from your wallet. Your plan is active.");
        setFlow(null);
        await refresh();
      }
    } catch (e) {
      notify.error(parseApiError(e).message);
      setFlow(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const renew = async () => {
    setBusy(true);
    try {
      await renewFromWallet();
      notify.success("Renewed from your wallet.");
      await refresh();
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const cancelPlan = async () => {
    setBusy(true);
    try {
      await cancelSubscription();
      notify.success(active ? "Plan cancelled." : "Selection cancelled.");
      setCancelOpen(false);
      await refresh();
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const active = current?.active ?? null;
  const pending = current?.pending ?? null;
  const planOf = (m: PlanModel) => plans?.find((p) => p.model === m) ?? null;
  const confirmPlan = flow?.step === "confirm" ? planOf(flow.model) : null;
  /** A fixed plan needs its monthly amount in the wallet. Commission needs no money up front. */
  const canAfford = (plan: Plan | null) => plan?.model !== "fixed" || (walletPaise !== null && walletPaise >= (plan.monthlyAmountPaise ?? 0));

  return (
    <div className="grid max-w-5xl gap-8">
      <PageHeading eyebrow="Station owner" title="Subscription plans" description="Choose how you pay EV Spot: a fixed monthly fee, or a share of each paid charging session." />
      <OwnerAccessCard access={current?.access ?? null} />
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}
      {!current && !loadError && (
        <p className="text-sm text-ink-secondary" aria-live="polite">
          Loading your subscription…
        </p>
      )}

      {current && (
        <Card className="grid gap-4" aria-label="Current plan">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-accent-tint text-ink-secondary">
                <CalendarClock className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm text-ink-muted">Your plan</p>
                <p className="text-xl font-semibold">{active ? MODEL_LABEL[active.model] : "No active plan"}</p>
              </div>
            </div>
            <SubscriptionStatusBadge status={active ? "active" : pending ? "pending" : subs[0]?.status === "expired" ? "expired" : "ended"} />
          </div>

          {active ? (
            <dl className="grid gap-3 sm:grid-cols-3">
              <Info3 label="Price you agreed to" value={planPrice(active)} />
              <Info3 label="Started" value={formatDate(active.startDate)} />
              {active.model === "fixed" ? (
                <Info3 label="Next renewal" value={formatDate(current.nextRenewalDate)} hint={active.renewalStatus === "due" ? "Renewal is due" : "Paid until then"} />
              ) : (
                <Info3 label="Terms accepted" value={formatDate(active.agreementAcceptedAt)} hint="No monthly fee" />
              )}
            </dl>
          ) : (
            <p className="text-sm text-ink-secondary">
              {subs[0]?.status === "expired" ? `Your fixed plan ended on ${formatDate(subs[0].expiryDate)}. Choose a plan below to continue.` : "Pick a plan below to get started."}
            </p>
          )}

          {pending && (
            <p className="flex items-start gap-2 rounded-xl bg-accent-tint p-3 text-sm text-ink-secondary">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              You chose the {MODEL_LABEL[pending.model].toLowerCase()}, but it is not active yet.{" "}
              {pending.model === "fixed" ? "It starts when your payment is verified." : "It starts when you accept the terms."}
              <span className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setCancelOpen(true)}>
                  Cancel selection
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => open(pending.model)}>
                  Continue
                </Button>
              </span>
            </p>
          )}

          {active && (
            <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
              <Button variant="outline" disabled={busy} onClick={() => setCancelOpen(true)}>
                {active.cancelledAt ? "End plan now" : "Cancel plan"}
              </Button>
              <p className="text-xs text-ink-muted">
                {active.cancelledAt
                  ? `Already cancelled, but still running until ${formatDate(active.expiryDate)}. Ending it now is not refunded, and you can choose either plan straight away.`
                  : active.model === "fixed"
                    ? `Ends straight away. You are paid until ${formatDate(active.expiryDate)}, but the rest of that month is not refunded.`
                    : "Ends straight away with no fee. You can then choose either plan."}
              </p>
            </div>
          )}

          {active?.model === "fixed" && current.canRenew && (
            <div className="flex flex-wrap items-center gap-3">
              <Button leftIcon={<RefreshCw className="size-4" />} isLoading={busy} disabled={busy} onClick={renew}>
                Renew for {formatRupees(active.pricing.monthlyAmountPaise ?? 0)}
              </Button>
              <p className="text-xs text-ink-muted">Adds one month after your current expiry date.</p>
            </div>
          )}
        </Card>
      )}

      {walletPaise !== null && (
        <p className="-mt-4 text-sm text-ink-secondary">
          Wallet balance <span className="font-semibold text-ink">{formatRupees(walletPaise)}</span>. Plans are paid from your wallet.{" "}
          <Link className="underline" to={APP_ROUTES.USER.OWNER_WALLET}>
            Add money
          </Link>
        </p>
      )}
      {plans && current && (
        <section aria-label="Available plans" className="grid gap-4 md:grid-cols-2">
          {(["fixed", "commission"] as const).map((model) => {
            const plan = planOf(model);
            const isCurrent = active?.model === model;
            const rule = current.switching[model];
            return (
              <Card key={model} tone={isCurrent ? "tint" : "default"} className="flex flex-col gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-10 place-items-center rounded-xl bg-primary text-on-primary" aria-hidden>
                      {model === "fixed" ? <CreditCard className="size-5" /> : <Percent className="size-5" />}
                    </span>
                    <h2 className="text-xl">{MODEL_LABEL[model]}</h2>
                  </div>
                  {isCurrent ? <SubscriptionStatusBadge status="active" /> : !plan && <SubscriptionStatusBadge status="disabled" />}
                </div>

                {plan ? (
                  <>
                    <p className="text-3xl font-semibold">
                      {model === "fixed" ? (
                        <>
                          {formatRupees(plan.monthlyAmountPaise ?? 0)}
                          <span className="text-base font-normal text-ink-muted"> / month</span>
                        </>
                      ) : (
                        <>
                          {plan.commissionPercent}%<span className="text-base font-normal text-ink-muted"> of each paid session</span>
                        </>
                      )}
                    </p>
                    <p className="text-sm text-ink-secondary">
                      {model === "fixed"
                        ? "Pay one monthly amount. There are no commissions on the charging payments you receive."
                        : "No monthly fee. The platform deducts this percentage from each successfully paid charging transaction, and the rest goes to you."}
                    </p>
                    <ul className="grid gap-2 text-sm text-ink-secondary">
                      {plan.terms.slice(0, 4).map((t) => (
                        <li key={t} className="flex items-start gap-2">
                          <Check className="mt-0.5 size-4 shrink-0 text-[var(--status-available)]" aria-hidden />
                          {t}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="text-sm text-ink-secondary">This plan is not available right now.</p>
                )}

                <div className="mt-auto grid gap-2 pt-2">
                  <Button variant={model === "fixed" ? "primary" : "outline"} disabled={!plan || !rule.allowed || busy} onClick={() => open(model)}>
                    {isCurrent ? "Current plan" : model === "fixed" ? "Subscribe" : "Select Plan"}
                  </Button>
                  {plan && !rule.allowed && !isCurrent && rule.reason && <p className="text-xs text-ink-muted">{rule.reason}</p>}
                </div>
              </Card>
            );
          })}
        </section>
      )}

      <Card className="grid gap-4">
        <div role="tablist" aria-label="History" className="flex flex-wrap gap-2">
          {(
            [
              ["payments", "Subscription payments"],
              ["commissions", "Commission deductions"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
                tab === value ? "bg-[var(--sage)] text-[var(--forest)]" : "border border-line text-ink-secondary hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "payments" && (
          <>
            {!payments && !loadError && <p className="text-sm text-ink-secondary">Loading…</p>}
            {payments?.length === 0 && <p className="text-sm text-ink-secondary">No subscription payments yet. A fixed plan payment will show up here.</p>}
            <ul className="grid gap-2">
              {payments?.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
                  <div>
                    <p className="font-semibold">
                      {formatRupees(p.amountPaise)} · {p.kind === "renewal" ? "Renewal" : "New subscription"}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {formatDateTime(p.paidAt ?? p.createdAt)}
                      {p.status === "paid" && p.periodEnd ? ` · covers until ${formatDate(p.periodEnd)}` : ""}
                      {p.failureReason ? ` · ${p.failureReason}` : ""}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                      p.status === "paid"
                        ? "bg-[var(--status-available-bg)] text-[var(--status-available)]"
                        : p.status === "failed"
                          ? "bg-[var(--status-offline-bg)] text-[var(--status-offline)]"
                          : "bg-[var(--status-busy-bg)] text-[var(--status-busy)]",
                    )}
                  >
                    {p.status === "paid" ? "Paid" : p.status === "failed" ? "Failed" : "Awaiting payment"}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        {tab === "commissions" && (
          <>
            {totals && totals.count > 0 && (
              <dl className="grid gap-3 sm:grid-cols-3">
                <Info3 label="Paid by drivers" value={formatRupees(totals.grossPaise)} />
                <Info3 label="Platform commission" value={formatRupees(totals.commissionPaise)} />
                <Info3 label="You kept" value={formatRupees(totals.ownerNetPaise)} />
              </dl>
            )}
            {!commissions && !loadError && <p className="text-sm text-ink-secondary">Loading…</p>}
            {commissions?.length === 0 && (
              <p className="text-sm text-ink-secondary">No commission has been deducted yet. It appears here for each completed, paid session while you are on the commission plan.</p>
            )}
            <ul className="grid gap-2">
              {commissions?.map((c) => (
                <li key={c.id} className="grid gap-1 rounded-xl border border-line p-3 text-sm sm:grid-cols-[1fr_auto] sm:items-center">
                  <div>
                    <p className="font-semibold">
                      BKG-{c.bookingId.slice(-8).toUpperCase()} · {formatRupees(c.grossPaise)} paid
                    </p>
                    <p className="text-xs text-ink-muted">
                      {formatDateTime(c.createdAt)} · {c.commissionPercent}% commission
                      {c.refundedPaise > 0 ? ` · ${formatRupees(c.refundedPaise)} refunded to the driver` : ""}
                    </p>
                  </div>
                  <p className="text-right">
                    <span className="font-semibold">−{formatRupees(c.commissionPaise)}</span>
                    <span className="block text-xs text-ink-muted">You kept {formatRupees(c.ownerNetPaise)}</span>
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <ConfirmDialog
        open={cancelOpen}
        title={active ? "Cancel your plan?" : "Cancel this selection?"}
        description={
          active?.model === "commission"
            ? "The commission plan ends straight away with no fee. Your stations are hidden from drivers until you choose a plan."
            : active
              ? `Your monthly plan ends straight away, and your stations are hidden from drivers. You are paid until ${formatDate(active.expiryDate)}, but the rest of that month is not refunded.`
              : "Your selection is dropped. Nothing is charged."
        }
        confirmLabel={active ? "Cancel plan" : "Cancel selection"}
        cancelLabel="Keep it"
        busy={busy}
        onConfirm={cancelPlan}
        onCancel={() => setCancelOpen(false)}
      />

      <ConfirmDialog
        open={flow?.step === "confirm"}
        title={flow?.step === "confirm" ? (flow.model === "fixed" ? "Subscribe to the fixed monthly plan?" : "Select the commission plan?") : ""}
        description={
          flow?.step === "confirm" && confirmPlan
            ? flow.model === "fixed"
              ? `${formatRupees(confirmPlan.monthlyAmountPaise ?? 0)} is taken from your wallet now, for one month. The plan starts straight away.`
              : `The platform will keep ${confirmPlan.commissionPercent}% of each paid charging transaction. The plan starts when you accept these terms.`
            : undefined
        }
        confirmLabel={flow?.step === "confirm" && flow.model === "fixed" ? "Pay from wallet" : "Accept and activate"}
        cancelLabel="Not now"
        busy={busy}
        confirmDisabled={(flow?.step === "confirm" && flow.model === "commission" && !accepted) || (flow?.step === "confirm" && flow.model === "fixed" && !canAfford(confirmPlan))}
        onConfirm={confirmChoice}
        onCancel={() => setFlow(null)}
      >
        {confirmPlan && (
          <ul className="grid gap-1.5 text-xs text-ink-secondary">
            {confirmPlan.terms.map((t) => (
              <li key={t} className="flex items-start gap-2">
                <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        )}
        {flow?.step === "confirm" && flow.model === "commission" && (
          <Checkbox checked={accepted} onChange={(e) => setAccepted(e.target.checked)} label={`I accept the ${confirmPlan?.commissionPercent ?? ""}% commission terms`} />
        )}
        {flow?.step === "confirm" && flow.model === "fixed" && confirmPlan && walletPaise !== null && !canAfford(confirmPlan) && (
          <p className="text-xs text-ink-secondary">
            Your wallet has {formatRupees(walletPaise)}. Add {formatRupees((confirmPlan.monthlyAmountPaise ?? 0) - walletPaise)} on your{" "}
            <Link className="underline" to={APP_ROUTES.USER.OWNER_WALLET}>
              wallet page
            </Link>{" "}
            first.
          </p>
        )}
        {flow?.step === "confirm" && current?.active?.model === "commission" && flow.model === "fixed" && <p className="text-xs text-ink-muted">Your commission plan ends once this plan is paid.</p>}
      </ConfirmDialog>
    </div>
  );
}

function Info3({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line p-4">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="mt-1 text-lg font-semibold">{value}</dd>
      {hint && <dd className="text-xs text-ink-muted">{hint}</dd>}
    </div>
  );
}
