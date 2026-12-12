/*
 * The financial reconciliation report: stored records compared with each other. Read only. It changes, repairs and refunds
 * nothing.
 *
 * It is not a snapshot: no transaction is assumed, so records can change between one read and the next. A fault is called
 * confirmed only when two separate readings of the whole database both find it, exactly the same, in records that were not
 * written lately. Anything seen once is ambiguous.
 */
import {
  readBookings,
  readCaptureReviews,
  readCommissions,
  readLines,
  readPayments,
  readRevenue,
  readSubscriptions,
  readWalkIns,
  readWallets,
  type Check,
  type Finding,
  type Recent,
  type Severity,
} from "./records.js";
import type { InferredMatch } from "./legacyPayouts.js";
import { sessionChecks, type PayoutLinks } from "./sessionChecks.js";
import { captureReviewChecks, subscriptionChecks } from "./subscriptionChecks.js";
import { walletChecks } from "./walletChecks.js";

export type { Finding, Severity, Check } from "./records.js";
export type { InferredMatch } from "./legacyPayouts.js";

export const DEFAULT_GRACE_MS = 15 * 60_000;

export interface ReconcileOptions {
  /** Called after each part of a reading, so tests can change records between parts. */
  afterRead?: (name: "wallets" | "sessions" | "plans" | "lines", reading: number) => Promise<void>;
}

export interface SummaryRow {
  check: Check;
  code: string;
  severity: Severity;
  count: number;
  amountPaise: number;
}

export interface ReconciliationReport {
  generatedAt: string;
  graceMinutes: number;
  scanned: { wallets: number; walletLines: number; bookings: number; walkIns: number; subscriptions: number; subscriptionPayments: number };
  totals: { confirmed: number; ambiguous: number };
  summary: SummaryRow[];
  findings: Finding[];
  payoutLinks: PayoutLinks;
  /** Owner credits tied to a walk-in by inference. Not discrepancies, and not proof: listed so a person can check them. */
  inferredMatches: InferredMatch[];
}

type Scanned = ReconciliationReport["scanned"];

async function reading(number: number, recent: Recent, options: ReconcileOptions): Promise<{ findings: Finding[]; scanned: Scanned; inferred: InferredMatch[]; links: PayoutLinks }> {
  // Records that point at history are read before the history, so a line being written meanwhile is seen rather than missed.
  const wallets = await readWallets();
  await options.afterRead?.("wallets", number);
  const [bookings, walkIns, commissions] = await Promise.all([readBookings(), readWalkIns(), readCommissions()]);
  await options.afterRead?.("sessions", number);
  const [subscriptions, payments, revenue, reviews] = await Promise.all([readSubscriptions(), readPayments(), readRevenue(), readCaptureReviews()]);
  await options.afterRead?.("plans", number);
  const lines = await readLines();
  await options.afterRead?.("lines", number);

  const sessions = sessionChecks({ bookings, walkIns, lines, wallets, commissions, subscriptions, recent });
  const findings = [
    ...(await walletChecks(wallets, lines, recent)),
    ...subscriptionChecks(subscriptions, payments, revenue, lines, recent),
    ...captureReviewChecks(reviews, payments, recent),
    ...sessions.findings,
  ];
  return {
    findings,
    scanned: { wallets: wallets.length, walletLines: lines.length, bookings: bookings.length, walkIns: walkIns.length, subscriptions: subscriptions.length, subscriptionPayments: payments.length },
    inferred: sessions.inferred,
    links: sessions.links,
  };
}

const identity = (f: Finding): string => `${f.check}|${f.code}|${JSON.stringify(f.refs)}|${f.amountPaise ?? ""}`;
const SEEN_ONCE = " Seen in only one of two readings, so records were changing: run the report again.";

/** What both readings call confirmed stays so. Anything only one of them called confirmed is ambiguous. */
function agreed(first: Finding[], second: Finding[]): Finding[] {
  const before = new Set(first.filter((f) => f.severity === "confirmed").map(identity));
  const after = new Set(second.map(identity));
  const once = (f: Finding): Finding => ({ ...f, severity: "ambiguous", detail: f.detail + SEEN_ONCE });
  return [...second.map((f) => (f.severity === "confirmed" && !before.has(identity(f)) ? once(f) : f)), ...first.filter((f) => f.severity === "confirmed" && !after.has(identity(f))).map(once)];
}

export async function reconcile(now: Date = new Date(), graceMs: number = DEFAULT_GRACE_MS, options: ReconcileOptions = {}): Promise<ReconciliationReport> {
  const recent: Recent = (at) => at !== undefined && now.getTime() - Number(at) < graceMs;
  const first = await reading(1, recent, options);
  let { findings, scanned, inferred, links } = first;
  // With nothing confirmed there is nothing to make sure of.
  if (findings.some((f) => f.severity === "confirmed")) {
    const second = await reading(2, recent, options);
    findings = agreed(first.findings, second.findings);
    scanned = second.scanned;
    // Like a confirmed fault, a match has to be read the same way twice.
    const before = new Set(first.inferred.map((m) => `${m.walkInId}|${m.creditLineId}`));
    inferred = second.inferred.filter((m) => before.has(`${m.walkInId}|${m.creditLineId}`));
    links = { ...second.links, inferred: inferred.length };
  }
  findings.sort((a, b) => b.severity.localeCompare(a.severity) || a.check.localeCompare(b.check) || a.code.localeCompare(b.code));

  const summary = new Map<string, SummaryRow>();
  for (const f of findings) {
    const key = `${f.check}|${f.code}|${f.severity}`;
    const row = summary.get(key) ?? { check: f.check, code: f.code, severity: f.severity, count: 0, amountPaise: 0 };
    row.count++;
    row.amountPaise += f.amountPaise ?? 0;
    summary.set(key, row);
  }
  return {
    generatedAt: now.toISOString(),
    graceMinutes: graceMs / 60_000,
    scanned,
    totals: { confirmed: findings.filter((f) => f.severity === "confirmed").length, ambiguous: findings.filter((f) => f.severity === "ambiguous").length },
    summary: [...summary.values()],
    findings,
    payoutLinks: links,
    inferredMatches: inferred,
  };
}
