/*
 * Compares wallet balances, wallet history, bookings, walk-ins and plan records with each other and prints what does not
 * agree. Read only: it writes nothing, repairs nothing, refunds nothing and builds no index or collection. Record ids and
 * amounts only; no names, contacts, notes, keys, payment references or credentials.
 *
 * Plan payments, commission and revenue are read from this service's database (MONGODB_URI). Everything else is asked of
 * the service that owns it, so those must be running: WALLET_SERVICE_URL, BOOKING_SERVICE_URL, SUBSCRIPTION_SERVICE_URL and
 * INTERNAL_SERVICE_KEY. It reads whole collections: prefer a quiet hour.
 *
 * For a production run give it a database user that can only read, and --require-read-only, which refuses to start unless
 * the database confirms that.
 *
 *   npm run reconcile:report
 *   npm run reconcile:report -- --require-read-only
 *   npm run reconcile:report -- --json --confirmed-only --grace=60 --max-records=2000000
 *
 * Exit code 2 when there is a confirmed discrepancy, 0 otherwise, 1 when the report could not be made.
 */
import "reflect-metadata";
import { Logger } from "@nestjs/common";
import mongoose from "mongoose";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import type { AppConfig } from "../config/app-config.type";
import appConfig from "../config/app.config";
import databaseConfig from "../database/config/database.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import { AppLogger } from "../logger/app-logger";
import { countRecords, usePaymentDatabase, useRecordSources } from "../reconciliation/records";
import { reconcile } from "../reconciliation/report";
import { databaseAccess, defaultMaxRecords } from "../reconciliation/safety";
import { serviceRecords } from "../reconciliation/sources";

class Refusal extends Error {}

const rupees = (paise: number): string => `₹${(paise / 100).toFixed(2)}`;

async function main(): Promise<void> {
  // What the clients log, as the service itself logs it.
  Logger.overrideLogger(new AppLogger(appConfig() as AppConfig));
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

  try {
    const services = clientsConfig() as ClientsConfig;
    await mongoose.connect((databaseConfig() as DatabaseConfig).url, { autoIndex: false, autoCreate: false });
    usePaymentDatabase(mongoose.connection.db!);
    useRecordSources(serviceRecords({ wallet: services.walletServiceUrl, booking: services.bookingServiceUrl, subscription: services.subscriptionServiceUrl }, services.internalServiceKey));
    const access = await databaseAccess();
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
          `${c.subscriptions} subscriptions, ${c.subscriptionPayments} plan payments (database: ${mongoose.connection.name}).`,
      );
    }
    process.exitCode = report.totals.confirmed > 0 ? 2 : 0;
  } catch (e) {
    // Only the error's kind is printed: its message can name the server or the user. A refusal's message is our own.
    console.error(e instanceof Refusal ? e.message : `The report could not be made: ${e instanceof Error ? e.name : "unknown error"}.`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

void main();
