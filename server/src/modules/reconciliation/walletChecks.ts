/*
 * Each wallet against its own history, and against the proofs it keeps beside the balance (energy markers, booking fee
 * entries). A wallet starts at zero, so its balance should always be every credit minus every debit.
 */
import { BOOKING_FEE_PAISE } from "../booking/constants/booking.constants.js";
import { creditLineKey, debitLineKey } from "../payment/energyPayment.constants.js";
import { groupBy, ids, readLinesOf, readWallet, signed, type Finding, type Line, type Recent, type WalletRow } from "./records.js";

/** A history line a wallet's own proof says should exist. `pending` when whatever writes it may still do so. */
interface Missing {
  code: "plan_history_line_missing" | "energy_history_line_missing" | "booking_fee_line_missing" | "refund_line_missing" | "payout_line_missing";
  /** What the missing line would add to the history: negative for a debit. */
  paise: number;
  pending: boolean;
  bookingId?: string;
}

const EARN = creditLineKey("");
const DEBIT = debitLineKey("");

function missingLines(wallet: WalletRow, lines: Line[], recent: Recent): Missing[] {
  const has = new Set(lines.flatMap((l) => (l.requestKey ? [`${l.type}|${l.requestKey}`] : [])));
  const missing: Missing[] = [];
  for (const m of wallet.energyMarkers ?? []) {
    const earn = m.key.endsWith(EARN);
    const closure = m.key.startsWith("closure:");
    // A plan payment's debit and refund are the owner's (see WalletPlanPayments).
    const plan = m.key.startsWith("plan:");
    // Money returned for a gateway capture: one refund line under the marker's own key.
    if (m.key.startsWith("gateway:")) {
      if (!has.has(`refund|${m.key}`)) missing.push({ code: "refund_line_missing", paise: m.amountPaise, pending: !m.settled || recent(m.at) });
      continue;
    }
    if (plan) {
      const [planType, planKeyed, planCode, planSign] = m.key.endsWith("#refund")
        ? (["refund", m.key, "refund_line_missing", 1] as const)
        : (["subscription", `${m.key}${DEBIT}`, "plan_history_line_missing", -1] as const);
      if (!has.has(`${planType}|${planKeyed}`)) missing.push({ code: planCode, paise: planSign * m.amountPaise, pending: !m.settled || recent(m.at) });
      continue;
    }
    const [type, requestKey, code, sign] = earn
      ? (["earning", m.key, "payout_line_missing", 1] as const)
      : closure
        ? (["refund", m.key, "refund_line_missing", 1] as const)
        : (["booking", `${m.key}${DEBIT}`, "energy_history_line_missing", -1] as const);
    // An unsettled marker's work is still being finished by a sweep; a settled one never will be.
    if (!has.has(`${type}|${requestKey}`)) missing.push({ code, paise: sign * m.amountPaise, pending: !m.settled || recent(m.at) });
  }
  for (const h of wallet.requestHolds ?? []) {
    const requestKey = `${h.key}#${h.cycle ?? 0}`;
    const bookingId = h.bookingId;
    const pending = h.state === "held" || !!h.owesLines || recent(h.at) || recent(wallet.updatedAt);
    if (!has.has(`booking|${requestKey}`)) {
      // A released fee was taken and given back: both lines are due.
      missing.push({ code: "booking_fee_line_missing", paise: -BOOKING_FEE_PAISE, pending, bookingId });
    }
    if (h.state === "released" && !has.has(`refund|${requestKey}`)) missing.push({ code: "refund_line_missing", paise: BOOKING_FEE_PAISE, pending, bookingId });
  }
  return missing;
}

export async function walletChecks(wallets: WalletRow[], lines: Line[], recent: Recent): Promise<Finding[]> {
  const findings: Finding[] = [];
  const byUser = groupBy(lines, (l) => l.userId);

  for (let wallet of wallets) {
    const userId = wallet.userId;
    let own = byUser.get(userId) ?? [];
    byUser.delete(userId);
    const net = () => own.reduce((n, l) => n + signed(l), 0);
    if (wallet.balancePaise !== net()) {
      // The wallet and its lines were read at different moments: look at both again before saying anything.
      wallet = (await readWallet(wallet.userId)) ?? wallet;
      own = await readLinesOf(userId);
    }
    const refs = { userId, walletId: wallet._id };
    const missing = missingLines(wallet, own, recent);

    for (const m of missing) {
      findings.push({
        check: "session_records",
        code: m.code,
        severity: m.pending ? "ambiguous" : "confirmed",
        refs: { ...refs, ...(m.bookingId ? { bookingId: m.bookingId } : {}) },
        amountPaise: Math.abs(m.paise),
        detail: m.pending ? "The wallet shows money moved and the history line is not there yet; unfinished work may still write it." : "The wallet shows money moved and no history line records it.",
      });
    }

    if (wallet.balancePaise < 0)
      findings.push({ check: "wallet_balance", code: "negative_balance", severity: "confirmed", refs, actualPaise: wallet.balancePaise, detail: "A wallet balance is below zero." });

    const difference = wallet.balancePaise - net();
    if (difference === 0) continue;
    const pendingPaise = missing.filter((m) => m.pending).reduce((n, m) => n + m.paise, 0);
    const explained = pendingPaise === difference;
    const inFlight = recent(wallet.updatedAt) || own.some((l) => recent(l.createdAt));
    findings.push({
      check: "wallet_balance",
      code: "balance_mismatch",
      severity: explained || inFlight ? "ambiguous" : "confirmed",
      refs,
      amountPaise: Math.abs(difference),
      expectedPaise: net(),
      actualPaise: wallet.balancePaise,
      detail: explained
        ? "The difference is exactly what unfinished work has not yet written to the history."
        : inFlight
          ? "The wallet changed too recently to say; run the report again later."
          : `The balance is ${difference > 0 ? "higher" : "lower"} than the history adds up to.`,
    });
  }

  for (const [userId, own] of byUser) {
    // A wallet made after the wallets were read is not a missing one.
    if (await readWallet(userId)) continue;
    findings.push({
      check: "wallet_balance",
      code: "history_without_wallet",
      severity: "confirmed",
      refs: { userId, lineIds: ids(own).slice(0, 20) },
      actualPaise: 0,
      detail: "History lines exist for a user with no wallet.",
    });
  }
  return findings;
}
