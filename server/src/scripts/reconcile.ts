/*
 * Compares wallet balances, wallet history, bookings, walk-ins and plan records with each other and prints what does not
 * agree. Read only: it writes nothing, repairs nothing, refunds nothing and builds no index or collection. Record ids and
 * amounts only; no names, contacts, notes, keys, payment references or credentials.
 *
 * It reads four databases: the server's (MONGODB_URI), the wallet service's (WALLET_MONGODB_URI), the subscription
 * service's (SUBSCRIPTION_MONGODB_URI) and the payment service's (PAYMENT_MONGODB_URI).
 *
 * For a production run give it database users that can only read, and --require-read-only, which refuses to start unless the
 * databases confirm that. It reads whole collections: prefer a secondary (readPreference=secondaryPreferred) or a quiet hour.
 *
 *   npm run reconcile:report
 *   npm run reconcile:report -- --require-read-only
 *   npm run reconcile:report -- --json --confirmed-only --grace=60 --max-records=2000000
 *
 * Exit code 2 when there is a confirmed discrepancy, 0 otherwise, 1 when the report could not be made.
 */
import "dotenv/config";
import mongoose from "mongoose";
import { countRecords, usePaymentDatabase, useSubscriptionDatabase, useWalletDatabase } from "../modules/reconciliation/records.js";
import { reconcile } from "../modules/reconciliation/report.js";
import { databaseAccess, defaultMaxRecords } from "../modules/reconciliation/safety.js";

const args = process.argv.slice(2);
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
// A misspelt option must not quietly run without what it asked for.
const unknown = args.find((a) => !/^(--json|--confirmed-only|--require-read-only|--grace=\d+|--max-records=\d+)$/.test(a));
if (unknown) fail(`Unknown or incomplete option: ${unknown}`);
const numberOf = (name: string): number | undefined => {
  const given = args.find((a) => a.startsWith(`--${name}=`));
  return given === undefined ? undefined : Number(given.split("=")[1]);
};
const grace = numberOf("grace") ?? 15;
const maxRecords = numberOf("max-records") ?? defaultMaxRecords();

class Refusal extends Error {}
let wallets: mongoose.Connection | undefined;
let payments: mongoose.Connection | undefined;
let subscriptions: mongoose.Connection | undefined;

const rupees = (paise: number): string => `₹${(paise / 100).toFixed(2)}`;

try {
  await mongoose.connect(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/evspot", { autoIndex: false, autoCreate: false });
  wallets = await mongoose.createConnection(process.env.WALLET_MONGODB_URI ?? "mongodb://127.0.0.1:27017/wallet_db", { autoIndex: false, autoCreate: false }).asPromise();
  useWalletDatabase(wallets.db!);
  payments = await mongoose.createConnection(process.env.PAYMENT_MONGODB_URI ?? "mongodb://127.0.0.1:27017/payment_db", { autoIndex: false, autoCreate: false }).asPromise();
  usePaymentDatabase(payments.db!);
  subscriptions = await mongoose.createConnection(process.env.SUBSCRIPTION_MONGODB_URI ?? "mongodb://127.0.0.1:27017/subscription_db", { autoIndex: false, autoCreate: false }).asPromise();
  useSubscriptionDatabase(subscriptions.db!);
  const each = [await databaseAccess(), await databaseAccess(wallets), await databaseAccess(payments), await databaseAccess(subscriptions)];
  const access = { authenticated: each.every((a) => a.authenticated), writeActions: [...new Set(each.flatMap((a) => a.writeActions))].sort() };
  const readOnly = access.authenticated && access.writeActions.length === 0;
  const why = access.authenticated ? `this database user can also write (${access.writeActions.join(", ")})` : "the database asked for no user, so it enforces no permissions";
  if (!readOnly && args.includes("--require-read-only")) throw new Refusal(`Not run: ${why}. Connect as a user that can only read.`);
  if (!readOnly) console.error(`Warning: ${why}. The report only reads, but the database is not what guarantees it.`);
  const records = await countRecords();
  if (records > maxRecords)
    throw new Refusal(`Not run: about ${records} records, more than the limit of ${maxRecords}. Give the process more memory (NODE_OPTIONS=--max-old-space-size=4096) or pass --max-records.`);
  const report = await reconcile(new Date(), grace * 60_000);
  const only = args.includes("--confirmed-only");
  const findings = only ? report.findings.filter((f) => f.severity === "confirmed") : report.findings;
  const inferredMatches = only ? [] : report.inferredMatches;
  if (args.includes("--json")) console.log(JSON.stringify({ ...report, findings, inferredMatches, summary: only ? report.summary.filter((s) => s.severity === "confirmed") : report.summary }));
  else {
    for (const f of findings) {
      const refs = Object.entries(f.refs)
        .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(",") : v}`)
        .join(" ");
      const money = [
        f.amountPaise === undefined ? "" : `amount=${rupees(f.amountPaise)}`,
        f.expectedPaise === undefined ? "" : `expected=${rupees(f.expectedPaise)}`,
        f.actualPaise === undefined ? "" : `actual=${rupees(f.actualPaise)}`,
      ]
        .filter(Boolean)
        .join(" ");
      console.log(`${f.severity.toUpperCase().padEnd(9)} ${f.code}  ${money}\n          ${refs}\n          ${f.detail}`);
    }
    if (inferredMatches.length) console.log("\nInferred payout matches (not discrepancies and not proof; no record ties these together):");
    for (const m of inferredMatches) {
      console.log(
        `INFERRED  amount=${rupees(m.amountPaise)}\n          walkInId=${m.walkInId} userId=${m.ownerId} debitLineId=${m.debitLineId} creditLineId=${m.creditLineId}\n          ${m.evidence}`,
      );
    }
    const l = report.payoutLinks;
    console.log(`\nOwner payouts tied to their session: ${l.recorded} by a recorded id or key, ${l.inferred} inferred, ${l.ambiguous} left ambiguous.`);
    console.log("\nSummary (one problem can appear under more than one check, so amounts do not add up across rows):");
    for (const s of report.summary) console.log(`  ${s.severity.padEnd(9)} ${s.check.padEnd(30)} ${s.code.padEnd(36)} ${String(s.count).padStart(5)}  ${rupees(s.amountPaise)}`);
    const c = report.scanned;
    console.log(
      `${report.totals.confirmed} confirmed, ${report.totals.ambiguous} ambiguous. Read ${c.wallets} wallets, ${c.walletLines} lines, ${c.bookings} bookings, ${c.walkIns} walk-ins, ` +
        `${c.subscriptions} subscriptions, ${c.subscriptionPayments} plan payments (databases: ${mongoose.connection.name}, ${wallets.name}, ${payments.name}, ${subscriptions.name}).`,
    );
  }
  process.exitCode = report.totals.confirmed > 0 ? 2 : 0;
} catch (e) {
  // Only the error's kind is printed: its message can name the server or the user. A refusal's message is our own.
  console.error(e instanceof Refusal ? e.message : `The report could not be made: ${e instanceof Error ? e.name : "unknown error"}.`);
  process.exitCode = 1;
} finally {
  await Promise.all([mongoose.disconnect(), wallets?.close(), payments?.close(), subscriptions?.close()]);
}
