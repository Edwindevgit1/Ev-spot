/*
 * Each booking and walk-in against the wallet lines its state calls for: what the driver was charged and given back, and
 * what the owner was paid. Lines are found by the references the session keeps and by the request keys the services use.
 * Money is compared as a net amount per session, so a fee taken, returned and taken again nets out correctly.
 */
import { commissionFor } from "../subscription/services/commission.service.js";
import { matchLegacyPayouts, type InferredMatch } from "./legacyPayouts.js";
import { closureRefundKey, creditLineKey, debitLineKey, energyKey } from "../payment/energyPayment.constants.js";
import { groupBy, ids, sum, type Finding, type Line, type Recent, type Refs, type Row, type WalletRow } from "./records.js";

interface Input {
  bookings: Row[];
  walkIns: Row[];
  lines: Line[];
  wallets: WalletRow[];
  commissions: Row[];
  subscriptions: Row[];
  recent: Recent;
}

const isEnergyLine = (l: Line): boolean => !!l.requestKey?.startsWith("energy:") || !!l.energy;

/**
 * Older servers took the energy, lost a race to another request, and gave the whole amount back. Each such refund cancels one
 * of the debits, so neither counts. The debit the session refers to is the one that stands.
 */
function withoutReturned(debits: Line[], returns: Line[], standing: string | undefined): { debits: Line[]; returned: Line[] } {
  const left = [...debits];
  const returned: Line[] = [];
  for (const back of returns) {
    const at = left.findIndex((l) => l.amountPaise === back.amountPaise && l._id !== standing && !l.requestKey);
    if (at < 0) continue;
    returned.push(left.splice(at, 1)[0]!, back);
  }
  return { debits: left, returned };
}

/** How owners' credits were tied to their sessions: by an id or key on record, by inference, or not for want of one reading. */
export interface PayoutLinks {
  recorded: number;
  inferred: number;
  ambiguous: number;
}

export function sessionChecks({ bookings, walkIns, lines, wallets, commissions, subscriptions, recent }: Input): { findings: Finding[]; inferred: InferredMatch[]; links: PayoutLinks } {
  const findings: Finding[] = [];
  const byId = new Map(lines.map((l) => [l._id, l]));
  const byBooking = groupBy(lines, (l) => l.bookingId);
  const byKey = groupBy(lines, (l) => (l.requestKey ? `${l.userId}|${l.requestKey}` : undefined));
  const holds = new Map(wallets.flatMap((w) => (w.requestHolds ?? []).map((h) => [`${w.userId}|${h.key}`, h] as const)));
  const commissionOf = new Map(commissions.map((c) => [String(c.bookingId), c]));
  const subs = new Map(subscriptions.map((s) => [s._id, s]));
  const plansOf = groupBy(
    subscriptions.filter((s) => s.planType === "commission" && s.startDate),
    (s) => String(s.ownerId),
  );
  /** Which session says each wallet line is its own. */
  const linkedTo = new Map<string, string>();
  /** "Unused energy refunded" lines, by driver and booking ("" for walk-ins, whose lines name no session). */
  const unusedOf = groupBy(
    lines.filter((l) => l.unusedRefund && !l.requestKey),
    (l) => `${l.userId}|${l.bookingId ?? ""}`,
  );
  /** Lines some session accounts for, so the ones nothing accounts for can be found afterwards. */
  const claimed = new Set<string>();
  const claim = (list: Line[]) => {
    for (const l of list) claimed.add(l._id);
    return list;
  };
  const unique = (list: (Line | undefined)[]) => [...new Map(list.filter((l): l is Line => !!l).map((l) => [l._id, l])).values()];

  const add = (code: string, settled: boolean, refs: Refs, detail: string, money: { amountPaise?: number; expectedPaise?: number; actualPaise?: number } = {}) =>
    findings.push({ check: "session_records", code, severity: settled ? "confirmed" : "ambiguous", refs, ...money, detail });

  const legacy = matchLegacyPayouts(walkIns, lines, byId, commissionOf);
  let recorded = 0;

  for (const [kind, sessions] of [
    ["booking", bookings],
    ["walk_in", walkIns],
  ] as const) {
    for (const s of sessions) {
      const id = s._id;
      const driver = String(s.userId);
      const owner = s.ownerId ? String(s.ownerId) : undefined;
      const isBooking = kind === "booking";
      const ref = (list: Line[], extra: Partial<Refs> = {}): Refs => ({
        ...(isBooking ? { bookingId: id } : { walkInId: id }),
        userId: driver,
        ...(list.length ? { lineIds: ids(list) } : {}),
        ...extra,
      });
      const quiet = !recent(s.updatedAt);
      const linked = byBooking.get(id) ?? [];
      const keyed = (user: string, requestKey: string) => byKey.get(`${user}|${requestKey}`) ?? [];
      // A reference to a line that is not this user's line is itself a fault.
      const referenced = (value: unknown): Line | undefined => {
        if (typeof value !== "string") return undefined;
        const line = byId.get(value);
        if (!line) add("referenced_line_missing", quiet, ref([]), "The session refers to a wallet line that does not exist.");
        else if (line.userId !== driver) {
          add("referenced_line_of_another_user", true, ref([line]), "The session refers to a wallet line of another user.");
          return undefined;
        }
        return line;
      };

      for (const lineId of [s.paymentTransactionId, s.energyPaymentTransactionId, s.refundTransactionId]) {
        if (typeof lineId !== "string") continue;
        const other = linkedTo.get(lineId);
        if (other === undefined) linkedTo.set(lineId, id);
        else if (other !== id)
          add("wallet_line_used_twice", true, { ...ref([]), lineIds: [lineId] }, "Two sessions say the same wallet line is theirs.", { amountPaise: byId.get(lineId)?.amountPaise ?? 0 });
      }

      /* ---- the energy */
      const debitKey = debitLineKey(energyKey(id));
      const energyRef = referenced(isBooking ? s.energyPaymentTransactionId : s.paymentTransactionId);
      const found = unique([...keyed(driver, debitKey), energyRef, ...linked.filter((l) => l.userId === driver && l.type === "booking" && l.direction === "debit" && isEnergyLine(l))]);
      const unused = unusedOf.get(`${driver}|${isBooking ? id : ""}`) ?? [];
      const attempts = withoutReturned(found, unused, energyRef?._id);
      // A returned attempt is accounted for and is no part of what the session was charged. Its refund is used up.
      claim(attempts.returned);
      for (const l of attempts.returned) if (l.unusedRefund) unused.splice(unused.indexOf(l), 1);
      const returnedIds = new Set(ids(attempts.returned));
      const energy = claim(attempts.debits);
      const due: number = s.payment?.amountPaise ?? (isBooking ? s.energyDuePaise : s.consumedPaise) ?? 0;
      const paidFor = due > 0 && s.status === "completed";
      if (paidFor) {
        // A completion from before the payment engine may have no line to point to at all.
        const modern = !!s.payment?.state || !!energyRef;
        if (energy.length === 0)
          add(
            "energy_charge_missing",
            quiet && modern,
            ref([]),
            modern ? "The session was paid and no energy debit exists." : "A completed session from before payment records, with no energy debit to show.",
            { amountPaise: due, expectedPaise: due, actualPaise: 0 },
          );
        else if (energy.length > 1)
          add("energy_charge_duplicated", true, ref(energy), "More than one energy debit for one session.", { amountPaise: sum(energy) - due, expectedPaise: due, actualPaise: sum(energy) });
        else if (energy[0]!.amountPaise !== due)
          add("energy_charge_amount_mismatch", true, ref(energy), "The energy debit is not for the amount the session was paid at.", {
            amountPaise: Math.abs(energy[0]!.amountPaise - due),
            expectedPaise: due,
            actualPaise: energy[0]!.amountPaise,
          });
      } else if (energy.length > 0 && s.status !== "completed") {
        const finishing = s.status === "awaiting_payment" && s.payment?.state === "processing";
        add("energy_charged_session_not_completed", quiet && !finishing, ref(energy), "The driver was charged for energy and the session is not completed.", { amountPaise: sum(energy) });
      }

      /* ---- the booking fee and anything paid up front, and what came back */
      if (isBooking) {
        const cycle: number = s.holdCycle ?? 0;
        const key: string | undefined = s.clientRequestId;
        const paymentRef = referenced(s.paymentTransactionId);
        const debits = unique([paymentRef, ...(key ? keyed(driver, `${key}#${cycle}`) : []), ...linked.filter((l) => l.userId === driver && l.type === "booking" && !isEnergyLine(l))]).filter(
          (l) => l.direction === "debit" && !returnedIds.has(l._id),
        );
        const debitKeys = debits.flatMap((l) => (l.requestKey ? [l.requestKey] : []));
        const refunds = unique([
          referenced(s.refundTransactionId),
          ...keyed(driver, closureRefundKey(id)),
          ...debitKeys.flatMap((k) => keyed(driver, k)),
          ...linked.filter((l) => l.userId === driver),
        ]).filter((l) => l.type === "refund" && l.direction === "credit" && !returnedIds.has(l._id));
        claim([...debits, ...refunds]);

        const paid: number = s.amountPaise ?? 0;
        // Bookings cancelled before refunds were counted on them say only "refunded", which means all of it. That is what the
        // booking claims, not proof: the history still has to show it.
        const legacyRefund = s.refundedPaise == null && s.paymentStatus === "refunded";
        const returned: number = legacyRefund ? paid : (s.refundedPaise ?? 0);
        const expected = paid - returned;
        const actual = sum(debits) - sum(refunds);
        const owed = s.refundObligation?.state === "pending" || s.closureRefund?.state === "pending" || (key ? !!holds.get(`${driver}|${key}`)?.owesLines : false);
        // No line anywhere and no reference: a booking from before the wallet kept one.
        const untraceable = debits.length === 0 && refunds.length === 0 && !s.paymentTransactionId && !key;
        if (actual !== expected) {
          const money = { amountPaise: Math.abs(actual - expected), expectedPaise: expected, actualPaise: actual };
          const lineRefs = ref([...debits, ...refunds]);
          if (untraceable) add("booking_history_untraceable", false, lineRefs, "The booking records a payment and has no wallet line at all; it may be older than the wallet history.", money);
          else if (actual > expected) {
            if (debits.length > 1 && sum(debits) - returned > paid) add("booking_charge_duplicated", quiet, lineRefs, "The driver was charged more than once for this booking.", money);
            else
              add(
                "booking_refund_missing",
                quiet && !owed,
                lineRefs,
                owed ? "A refund is recorded as owed and not yet made." : "The booking says money was returned and no refund line shows it.",
                money,
              );
          } else if (refunds.length > 1 && sum(refunds) > returned) add("booking_refund_duplicated", quiet, lineRefs, "More was returned for this booking than it records.", money);
          else if (debits.length === 0) add("booking_charge_missing", quiet, lineRefs, "The booking records a payment and no debit line exists.", money);
          else add("booking_refund_unrecorded", quiet, lineRefs, "A refund line exists that the booking does not record.", money);
        } else if (legacyRefund && sum(refunds) !== paid) {
          // The net agrees only because the charge is short as well, or there is no history at all: neither shows the refund.
          const proof = { amountPaise: Math.abs(paid - sum(refunds)), expectedPaise: paid, actualPaise: sum(refunds) };
          if (untraceable) add("booking_history_untraceable", false, ref([]), "The booking says it was refunded and has no wallet line at all; it may be older than the wallet history.", proof);
          else add("booking_refund_unproven", quiet, ref([...debits, ...refunds]), "The booking says it was refunded in full and the wallet history does not show that amount.", proof);
        }
      }

      /* ---- the owner's payout */
      if (!owner) continue;
      // The commission record names the line it was paid with, which is a record and not a guess.
      const paidWith = byId.get(String(commissionOf.get(id)?.ownerWalletTransactionId));
      const onRecord = unique([
        ...keyed(owner, creditLineKey(energyKey(id))),
        ...linked.filter((l) => l.userId === owner && l.type === "earning"),
        paidWith?.userId === owner && paidWith.type === "earning" && !claimed.has(paidWith._id) ? paidWith : undefined,
      ]);
      if (onRecord.length) recorded++;
      const guess = legacy.inferred.get(id);
      const earnings = claim(guess ? [byId.get(guess.creditLineId)!] : onRecord);
      const commission = commissionOf.get(id);
      const payout = s.payout;
      const earned: number | undefined = s.ownerEarnedPaise;
      const ownerRefs = { ...ref([]), userId: owner };
      if (payout && earned !== undefined && payout.grossPaise !== earned) {
        add("payout_gross_mismatch", quiet, ownerRefs, "The payout is not for what the session says the owner earned.", {
          amountPaise: Math.abs(payout.grossPaise - earned),
          expectedPaise: earned,
          actualPaise: payout.grossPaise,
        });
      }
      if (payout?.netPaise !== undefined) {
        // With a record, what it leaves; with none (and none named), the whole amount. A refunded record's net moves later.
        const right: number | undefined = commission ? (commission.refundedPaise ? undefined : commission.ownerNetPaise) : payout.commissionRecordId ? undefined : payout.grossPaise;
        if (right !== undefined && payout.netPaise !== right) {
          add("payout_net_wrong", quiet, ownerRefs, "The amount decided for the owner is not the payout less its commission.", {
            amountPaise: Math.abs(payout.netPaise - right),
            expectedPaise: right,
            actualPaise: payout.netPaise,
          });
        }
      }
      const gross: number = payout?.grossPaise ?? earned ?? 0;
      // Commission is taken from a completed charge or a written-off fee, never from anything else.
      if (commission && s.status !== "completed" && s.status !== "written_off") {
        add("commission_on_uncharged_session", quiet, { ...ownerRefs, subscriptionId: String(commission.subscriptionId) }, "A commission is recorded for a session that was never charged.", {
          amountPaise: commission.commissionPaise,
        });
      }
      if (commission) {
        const { grossPaise, commissionPercent, originalCommissionPaise, commissionPaise, ownerNetPaise, refundedPaise = 0 } = commission;
        const remaining = grossPaise - refundedPaise;
        const commissionRefs = { ...ownerRefs, subscriptionId: String(commission.subscriptionId) };
        if (
          originalCommissionPaise !== commissionFor(grossPaise, commissionPercent) ||
          commissionPaise !== Math.round((originalCommissionPaise * remaining) / grossPaise) ||
          ownerNetPaise !== remaining - commissionPaise
        ) {
          add("commission_miscalculated", true, commissionRefs, "The commission record's own figures do not add up.", {
            amountPaise: Math.abs(commissionPaise - commissionFor(remaining, commissionPercent)),
          });
        }
        const plan = subs.get(String(commission.subscriptionId));
        if (plan?.planType !== "commission" || plan.pricing?.commissionPercent !== commissionPercent)
          add("commission_rate_differs", true, commissionRefs, "The commission was not taken at the rate of the plan it names.", { amountPaise: commissionPaise });
        if (gross > 0 && grossPaise !== gross)
          add("commission_gross_mismatch", quiet, commissionRefs, "The commission was taken on another amount than the session earned.", {
            amountPaise: Math.abs(grossPaise - gross),
            expectedPaise: gross,
            actualPaise: grossPaise,
          });
        if (String(commission.ownerId) !== owner) add("commission_of_another_owner", true, commissionRefs, "The commission record belongs to another owner.", { amountPaise: commissionPaise });
      } else if (gross > 0 && (s.status === "completed" || s.status === "written_off")) {
        // Which plan applied is read from the subscriptions' dates, so this is an inference and never confirmed.
        const at: Date | undefined = s.completedAt ?? s.writtenOffAt;
        const plan = at && plansOf.get(owner)?.find((p) => p.startDate <= at && (!p.endedAt || p.endedAt > at));
        if (plan)
          add("commission_possibly_missing", false, { ...ownerRefs, subscriptionId: plan._id }, "The owner was on the commission plan then, and no commission is recorded.", {
            amountPaise: commissionFor(gross, plan.pricing.commissionPercent),
          });
      }
      if (payout?.commissionRecordId && !commission)
        add("commission_record_missing", quiet, { ...ref([]), userId: owner }, "The payout names a commission record that does not exist.", { amountPaise: payout.grossPaise });
      let owed = 0;
      // A session from before earnings were recorded on it does not say what the owner should have had.
      const unknown = !payout && !commission && earned === undefined && s.status !== "written_off";
      if (payout) owed = payout.netPaise ?? commission?.ownerNetPaise ?? payout.grossPaise ?? 0;
      else if (["completed", "cancelled", "rejected", "written_off"].includes(s.status)) owed = commission?.ownerNetPaise ?? s.ownerEarnedPaise ?? 0;
      const received = sum(earnings);
      const money = { amountPaise: Math.abs(received - owed), expectedPaise: owed, actualPaise: received };
      const ownerRef = ref(earnings, { userId: owner });
      if (earnings.length > 1) add("payout_duplicated", true, ownerRef, "The owner was credited more than once for one session.", money);
      else if (payout?.state === "pending") {
        if (quiet && earnings.length === 0) add("payout_pending", false, ownerRef, "The owner's payout is recorded as owed and not yet made.", money);
      } else if (received !== owed) {
        const candidates = legacy.contested.get(id);
        if (candidates) {
          add(
            "payout_match_ambiguous",
            false,
            { ...ownerRef, lineIds: candidates },
            "More than one reading fits: several owner credits could be this walk-in's payout, or one credit fits several walk-ins (one may be a duplicate or be missing). None was matched.",
            money,
          );
        } else if (unknown) add("payout_unverifiable", false, ownerRef, "The session does not say what the owner earned; it may be older than that record.", money);
        else if (earnings.length === 0) {
          // A walk-in from before payout records has no line that names it.
          add(
            "payout_missing",
            quiet && !!payout,
            ownerRef,
            payout ? "The payout is marked done and no earning line exists." : "No payout record and no earning line; the session may be older than payout records.",
            money,
          );
        } else if (owed === 0) add("payout_unexpected", quiet, ownerRef, "The owner was credited for a session that owes nothing.", money);
        else add("payout_amount_mismatch", quiet, ownerRef, "The owner's credit is not the amount the session owes.", money);
      }
    }
  }

  /* ---- money lines no session accounts for */
  const bookingIds = new Set(ids(bookings));
  const keyedBookings = new Set(bookings.flatMap((b) => (b.clientRequestId ? [`${String(b.userId)}|${b.clientRequestId}`] : [])));
  const unclaimed = lines.filter((l) => !claimed.has(l._id));

  for (const l of unclaimed.filter((x) => x.requestKey?.startsWith("energy:") || x.requestKey?.startsWith("closure:"))) {
    add("line_for_missing_session", !recent(l.createdAt), { userId: l.userId, lineIds: [l._id] }, "A wallet line belongs to a session that does not exist.", {
      amountPaise: l.amountPaise,
    });
  }
  // Fees of requests that never became a booking: taken and returned must cancel out.
  const loose = unclaimed.filter(
    (l) => (l.type === "booking" || l.type === "refund") && l.bookingId && !bookingIds.has(l.bookingId) && !l.requestKey?.startsWith("energy:") && !l.requestKey?.startsWith("closure:"),
  );
  for (const [group, own] of groupBy(loose, (l) => `${l.userId}|${l.requestKey ?? l.bookingId!}`)) {
    const net = sum(own.filter((l) => l.direction === "debit")) - sum(own.filter((l) => l.direction === "credit"));
    if (net === 0) continue;
    const [userId, requestKey] = group.split("|") as [string, string];
    const key = requestKey.split("#")[0]!;
    const hold = holds.get(`${userId}|${key}`);
    const open = hold?.state === "held" || !!hold?.owesLines || keyedBookings.has(`${userId}|${key}`) || own.some((l) => recent(l.createdAt));
    add(
      net > 0 ? "charge_without_booking" : "refund_without_charge",
      !open,
      { userId, bookingId: own[0]!.bookingId!, lineIds: ids(own) },
      net > 0 ? "A booking fee was taken and no booking holds it." : "Money was returned for a booking that was never charged.",
      { amountPaise: Math.abs(net) },
    );
  }

  /* ---- other money lines that nothing explains */
  const walkInIds = new Set(ids(walkIns));
  // An extra walk-in charge that was given back in full (see withoutReturned) is nothing to report.
  const spare = new Map<string, number>();
  for (const l of unclaimed.filter((x) => x.unusedRefund && !x.bookingId && !x.requestKey)) spare.set(`${l.userId}|${l.amountPaise}`, (spare.get(`${l.userId}|${l.amountPaise}`) ?? 0) + 1);
  for (const l of unclaimed) {
    const pair = `${l.userId}|${l.amountPaise}`;
    if (l.type === "booking" && !l.bookingId && !l.requestKey && (spare.get(pair) ?? 0) > 0) {
      spare.set(pair, spare.get(pair)! - 1);
      continue;
    }
    if (l.requestKey?.startsWith("energy:") || l.requestKey?.startsWith("closure:")) continue;
    const line = { userId: l.userId, lineIds: [l._id] };
    const onBooking = l.bookingId && bookingIds.has(l.bookingId) ? l.bookingId : undefined;
    if (onBooking && ["booking", "refund", "earning"].includes(l.type)) {
      add("unexplained_booking_line", !recent(l.createdAt), { ...line, bookingId: onBooking }, "A line on this booking belongs to neither its driver's charges nor its owner's payout.", {
        amountPaise: l.amountPaise,
      });
    } else if (l.type === "earning" && l.bookingId) {
      add("payout_without_session", !recent(l.createdAt), { ...line, bookingId: l.bookingId }, "An owner was credited for a booking that does not exist.", { amountPaise: l.amountPaise });
    } else if (!l.bookingId && !l.requestKey && (l.type === "earning" || l.type === "booking")) {
      // Nothing says which session this was for: an old walk-in line, or an extra charge or credit.
      add("unlinked_money_line", false, line, "A charge or earning that no session accounts for.", { amountPaise: l.amountPaise });
    }
  }
  for (const c of commissions.filter((x) => !bookingIds.has(String(x.bookingId)) && !walkInIds.has(String(x.bookingId)))) {
    add("commission_without_session", !recent(c.createdAt), { bookingId: String(c.bookingId) }, "A commission record belongs to no booking or walk-in.");
  }
  return { findings, inferred: [...legacy.inferred.values()], links: { recorded, inferred: legacy.inferred.size, ambiguous: legacy.contested.size } };
}
