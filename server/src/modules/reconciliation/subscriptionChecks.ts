/*
 * Plan payments, the plans they buy, the wallet lines that took the money and the platform's revenue lines. The rules they
 * are held to are the service's own: one payment buys one month of one subscription; a fixed plan is activated and extended
 * only by a paid payment; a commission plan only by accepting its terms.
 */
import { debitLineKey } from "../payment/energyPayment.constants.js";
import { gatewayRefundKey, planPaymentKey } from "../subscription/constants/subscription.constants.js";
import { groupBy, ids, sum, type Finding, type Line, type Recent, type Row } from "./records.js";

const WALLET = "wallet";
/** Clock and rounding slack between the two records of one moment. */
const SLACK_MS = 60_000;
/** The longest a wallet payment's record is made after its money is taken (both happen in one request). */
const CHARGE_WINDOW_MS = 60 * 60_000;

export function subscriptionChecks(subscriptions: Row[], payments: Row[], revenue: Row[], lines: Line[], recent: Recent): Finding[] {
  const findings: Finding[] = [];
  const subs = new Map(subscriptions.map((s) => [s._id.toString(), s]));
  const revenueOf = new Map(revenue.map((r) => [String(r.paymentId), r]));
  const paid = payments.filter((p) => p.status === "paid");
  const paidBySub = groupBy(paid, (p) => String(p.subscriptionId));
  const refs = (p: Row) => ({ userId: String(p.ownerId), subscriptionId: String(p.subscriptionId), paymentIds: [p._id.toString()] });
  const severityAt = (at?: Date | number) => (recent(at) ? ("ambiguous" as const) : ("confirmed" as const));

  /* ---- the same time paid for twice: paid payments of one owner whose months overlap */
  for (const [userId, own] of groupBy(paid, (p) => String(p.ownerId))) {
    const dated = own.filter((p) => p.periodStart && p.periodEnd).sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime() || a._id.toString().localeCompare(b._id.toString()));
    for (const p of own.filter((x) => !x.periodStart || !x.periodEnd)) {
      findings.push({
        check: "duplicate_subscription_charge",
        code: "paid_without_period",
        severity: "ambiguous",
        refs: refs(p),
        amountPaise: p.amountPaise,
        detail: "A paid payment does not say which month it bought.",
      });
    }
    let cluster: Row[] = [];
    let end = 0;
    const flush = () => {
      if (cluster.length > 1) {
        findings.push({
          check: "duplicate_subscription_charge",
          code: "period_paid_more_than_once",
          severity: "confirmed",
          refs: { userId, subscriptionId: String(cluster[0]!.subscriptionId), paymentIds: ids(cluster) },
          amountPaise: cluster.slice(1).reduce((n, p) => n + p.amountPaise, 0),
          detail: `${cluster.length} paid payments cover the same time. The amount is everything after the first.`,
        });
      }
      cluster = [];
    };
    for (const p of dated) {
      // A renewal starts exactly where the month before it ends, which is not an overlap.
      if (p.periodStart.getTime() >= end - SLACK_MS) flush();
      cluster.push(p);
      end = Math.max(end, p.periodEnd.getTime());
    }
    flush();
  }

  // Gateway payments were taken before revenue lines existed: one older than every revenue line cannot be judged.
  const firstRevenue = revenue.reduce((min, r) => Math.min(min, r.createdAt?.getTime() ?? min), Infinity);
  const revenueCount = new Map<string, number>();
  for (const r of revenue) revenueCount.set(String(r.paymentId), (revenueCount.get(String(r.paymentId)) ?? 0) + 1);

  /* ---- a payment whose subscription did not get what it paid for */
  for (const p of paid) {
    const sub = subs.get(String(p.subscriptionId));
    const add = (code: string, detail: string) => findings.push({ check: "payment_without_activation", code, severity: severityAt(p.updatedAt), refs: refs(p), amountPaise: p.amountPaise, detail });
    if (!sub) add("paid_subscription_missing", "The paid payment's subscription does not exist.");
    else if (p.kind === "initial" && !sub.startDate) add("paid_never_activated", "The payment is paid and its subscription was never activated.");
    else if (p.kind === "renewal" && p.periodEnd && (!sub.expiryDate || sub.expiryDate.getTime() < p.periodEnd.getTime() - SLACK_MS))
      add("paid_renewal_not_applied", "The renewal is paid and the subscription was not extended.");
    if (sub && sub.pricing?.monthlyAmountPaise !== undefined && sub.pricing.monthlyAmountPaise !== p.amountPaise) {
      findings.push({
        check: "payment_without_activation",
        code: "payment_amount_differs_from_plan",
        severity: "confirmed",
        refs: refs(p),
        expectedPaise: sub.pricing.monthlyAmountPaise,
        actualPaise: p.amountPaise,
        detail: "The amount paid is not the price the owner agreed to.",
      });
    }
    const entry = revenueOf.get(p._id);
    if ((revenueCount.get(p._id) ?? 0) > 1)
      findings.push({
        check: "session_records",
        code: "revenue_entry_duplicated",
        severity: "confirmed",
        refs: refs(p),
        amountPaise: p.amountPaise,
        detail: "One payment is counted as revenue more than once.",
      });
    if (!entry)
      findings.push({
        check: "session_records",
        code: "revenue_entry_missing",
        severity: p.paidAt && p.paidAt.getTime() >= firstRevenue - SLACK_MS ? severityAt(p.updatedAt) : "ambiguous",
        refs: refs(p),
        amountPaise: p.amountPaise,
        detail: "A paid payment has no platform revenue line.",
      });
    else if (entry.amountPaise !== p.amountPaise)
      findings.push({
        check: "session_records",
        code: "revenue_amount_mismatch",
        severity: "confirmed",
        refs: refs(p),
        expectedPaise: p.amountPaise,
        actualPaise: entry.amountPaise,
        detail: "The revenue line is not for the amount paid.",
      });
  }
  const paidIds = new Set(ids(paid));
  for (const r of revenue.filter((x) => !paidIds.has(String(x.paymentId)))) {
    findings.push({
      check: "activation_without_payment",
      code: "revenue_without_paid_payment",
      severity: severityAt(r.createdAt),
      refs: { userId: String(r.ownerId), paymentIds: [String(r.paymentId)] },
      amountPaise: r.amountPaise,
      detail: "A revenue line has no paid payment behind it.",
    });
  }

  /* ---- a plan that is, or was, running without the evidence it needs */
  for (const s of subscriptions) {
    const own = paidBySub.get(s._id.toString()) ?? [];
    const sref = { userId: String(s.ownerId), subscriptionId: s._id.toString() };
    const add = (code: string, detail: string, amountPaise?: number) =>
      findings.push({
        check: "activation_without_payment",
        code,
        severity: severityAt(s.updatedAt),
        refs: { ...sref, paymentIds: ids(own) },
        ...(amountPaise === undefined ? {} : { amountPaise }),
        detail,
      });
    if (s.status === "active" && !s.startDate) add("active_without_start", "The subscription is active and has no start date.");
    if (!s.startDate) continue;
    if (s.planType === "commission") {
      if (!s.agreementAcceptedAt) add("commission_without_acceptance", "A commission plan ran with no record that its terms were accepted.");
      continue;
    }
    if (own.length === 0) {
      add("activated_without_payment", "A fixed plan was activated and no paid payment exists for it.", s.pricing?.monthlyAmountPaise);
      continue;
    }
    // The paid months must follow each other from the start of this run of the plan to its expiry.
    let covered = s.startDate.getTime();
    for (const p of own.filter((x) => x.periodStart && x.periodEnd).sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime())) {
      if (p.periodStart.getTime() <= covered + SLACK_MS) covered = Math.max(covered, p.periodEnd.getTime());
    }
    const dated = own.some((p) => p.periodEnd);
    if (dated && s.expiryDate && s.expiryDate.getTime() > covered + SLACK_MS) add("runs_beyond_paid_time", "The plan runs over time that no payment bought.", s.pricing?.monthlyAmountPaise);
  }

  /* ---- what the wallet took for plans, against the payments that say why: each payment its own charge */
  const debits = lines.filter((l) => l.type === "subscription" && l.direction === "debit");
  const returned = lines.filter((l) => l.planRefund && l.direction === "credit");
  const walletPayments = payments.filter((p) => p.provider === WALLET);
  const owners = new Set([...debits.map((l) => l.userId), ...returned.map((l) => l.userId), ...walletPayments.map((p) => String(p.ownerId))]);
  const debitsBy = groupBy(debits, (l) => l.userId);
  const returnedBy = groupBy(returned, (l) => l.userId);
  const paymentsBy = groupBy(walletPayments, (p) => String(p.ownerId));
  const severityOf = (at: (Date | number | undefined)[]) => (at.some(recent) ? ("ambiguous" as const) : ("confirmed" as const));
  for (const userId of owners) {
    const free = [...(debitsBy.get(userId) ?? [])].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
    const back = [...(returnedBy.get(userId) ?? [])];
    const own = paymentsBy.get(userId) ?? [];
    const uncharged: Row[] = [];
    // Since wallet payments are keyed, the charge names its payment. Older ones are still paired by amount and time.
    const keyed = (x: Row) => String(x.providerOrderId ?? "").startsWith("wallet:");
    const unfinished: { payment: Row; line: Line }[] = [];
    for (const p of own.filter((x) => x.status !== "failed" && keyed(x))) {
      const at = free.findIndex((l) => l.requestKey === debitLineKey(planPaymentKey(p._id.toString())));
      if (at >= 0) {
        const [line] = free.splice(at, 1);
        if (p.status !== "paid") unfinished.push({ payment: p, line: line! });
      } else if (p.status === "paid") uncharged.push(p);
      // Not paid and nothing taken: an attempt that has not charged yet.
    }
    for (const { payment, line } of unfinished) {
      findings.push({
        check: "payment_without_activation",
        code: "wallet_charge_not_completed",
        severity: severityOf([line.createdAt]),
        refs: { userId, lineIds: [line._id], paymentIds: [payment._id.toString()] },
        amountPaise: line.amountPaise,
        detail: "The wallet was charged for a plan month and the payment was never completed.",
      });
    }
    // A failed payment's money was returned, or should have been: it claims no charge, so the two are netted below.
    for (const p of own.filter((x) => x.status !== "failed" && !keyed(x)).sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))) {
      const made: number | undefined = p.createdAt?.getTime();
      // The latest charge of this amount made in the same request as the record.
      const charges = (l: Line) => l.amountPaise === p.amountPaise && (made === undefined || l.createdAt === undefined || (l.createdAt <= made + SLACK_MS && l.createdAt >= made - CHARGE_WINDOW_MS));
      let at = free.length - 1;
      while (at >= 0 && !charges(free[at]!)) at--;
      if (at < 0) uncharged.push(p);
      else free.splice(at, 1);
    }
    const kept: Line[] = [];
    for (const l of free) {
      const at = back.findIndex((r) => r.amountPaise === l.amountPaise);
      if (at < 0) kept.push(l);
      else back.splice(at, 1);
    }
    if (kept.length) {
      findings.push({
        check: "payment_without_activation",
        code: "wallet_charge_without_payment",
        severity: severityOf(kept.map((l) => l.createdAt)),
        refs: { userId, lineIds: ids(kept), paymentIds: ids(own) },
        amountPaise: sum(kept),
        detail: "The wallet was charged for plan months with no payment record, and the money was not returned.",
      });
    }
    if (uncharged.length) {
      findings.push({
        check: "activation_without_payment",
        code: "wallet_payment_without_charge",
        severity: severityOf(uncharged.map((p) => p.updatedAt)),
        refs: { userId, paymentIds: ids(uncharged) },
        amountPaise: uncharged.reduce((n, p) => n + p.amountPaise, 0),
        detail: "Wallet payments are recorded that the wallet history does not show being charged.",
      });
    }
    if (back.length) {
      findings.push({
        check: "payment_without_activation",
        code: "plan_refund_without_charge",
        severity: severityOf(back.map((l) => l.createdAt)),
        refs: { userId, lineIds: ids(back) },
        amountPaise: sum(back),
        detail: "Plan money was returned to the wallet with no unused charge to return.",
      });
    }
  }
  /* ---- money the gateway took: each capture bought a month or was returned */
  const refundLines = new Set(lines.filter((l) => l.type === "refund").map((l) => l.requestKey));
  for (const p of payments.filter((x) => x.provider !== WALLET)) {
    const add = (code: string, detail: string, at?: Date | number) =>
      findings.push({ check: "payment_without_activation", code, severity: severityAt(at), refs: refs(p), amountPaise: p.amountPaise, detail });
    if (p.capturedAt && !p.returnedAt && p.status !== "paid")
      add("gateway_capture_unresolved", "A captured gateway payment has neither bought a month nor been returned.", p.status === "created" ? p.updatedAt : undefined);
    if (p.returnedAt && !refundLines.has(gatewayRefundKey(p._id.toString()))) add("gateway_return_line_missing", "A capture is marked returned and the wallet history does not show it.", p.returnedAt);
    for (const extra of p.extraCaptures ?? []) {
      if (!extra.returnedAt)
        add("gateway_extra_capture_unreturned", "The gateway took money more than once on one order and the extra has not been returned.", p.mode === "simulated" ? extra.capturedAt : undefined);
      else if (!refundLines.has(gatewayRefundKey(p._id.toString(), extra.providerPaymentId)))
        add("gateway_return_line_missing", "A capture is marked returned and the wallet history does not show it.", extra.returnedAt);
    }
  }
  for (const p of walletPayments.filter((x) => x.status === "created")) {
    // The wallet is charged before this record is made, so an open one is money taken and nothing given yet.
    findings.push({
      check: "payment_without_activation",
      code: "wallet_payment_never_settled",
      severity: severityAt(p.createdAt),
      refs: refs(p),
      amountPaise: p.amountPaise,
      detail: "A wallet payment was recorded and never settled.",
    });
  }
  return findings;
}

/** Captures the gateway reported that could not be acted on. Each needs a person, apart from the ones since confirmed. */
export function captureReviewChecks(reviews: Row[], payments: Row[], recent: Recent): Finding[] {
  const byId = new Map(payments.map((p) => [p._id.toString(), p]));
  const findings: Finding[] = [];
  for (const r of reviews) {
    const payment = r.paymentId ? byId.get(String(r.paymentId)) : undefined;
    const waiting = r.reason === "awaiting_amount";
    // The checkout call's copy of a capture the gateway has since confirmed on this order needs nothing.
    if (waiting && payment && (payment.providerPaymentId === r.providerPaymentId || payment.extraCaptures?.some((e: Row) => e.providerPaymentId === r.providerPaymentId))) continue;
    const amountPaise: number | undefined = r.amountPaise ?? (waiting ? payment?.amountPaise : undefined);
    findings.push({
      check: "payment_without_activation",
      code: "gateway_capture_for_review",
      severity: waiting && recent(r.createdAt) ? "ambiguous" : "confirmed",
      refs: { captureIds: [r._id.toString()], ...(r.ownerId ? { userId: String(r.ownerId) } : {}), ...(payment ? { paymentIds: [payment._id.toString()] } : {}) },
      ...(amountPaise === undefined ? {} : { amountPaise }),
      detail: `A gateway capture was kept aside and nothing was done with the money (${String(r.reason)}).`,
    });
  }
  return findings;
}
