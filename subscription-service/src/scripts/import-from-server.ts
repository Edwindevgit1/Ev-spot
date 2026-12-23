/*
 * Brings the plans and owners' subscriptions into this service's database, once.
 *
 *   SOURCE_MONGODB_URI=mongodb://.../<database> npm run import:server              says what it would do
 *   SOURCE_MONGODB_URI=mongodb://.../<database> npm run import:server -- --apply   does it
 *
 * The source is the database that has them now: the payment service's (payment_db) if that service has been running, where
 * they are newer; otherwise the server's (evspot). MONGODB_URI names this service's database (default subscription_db on this
 * machine). Back up both databases first. No name, contact or credential is printed.
 */
import mongoose from "mongoose";
import { importPlans } from "../services/migration/importPlans";

const args = process.argv.slice(2);
const sourceUri = process.env.SOURCE_MONGODB_URI;
if (!sourceUri || args.some((a) => a !== "--apply")) {
  console.error("Set SOURCE_MONGODB_URI to the database that has the plans now. The only option is --apply.");
  process.exit(1);
}

const source = mongoose.createConnection(sourceUri, { autoIndex: false, autoCreate: false });
const target = mongoose.createConnection(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/subscription_db", { autoIndex: false, autoCreate: false });
try {
  await Promise.all([source.asPromise(), target.asPromise()]);
  if (source.name === target.name && source.host === target.host && source.port === target.port) throw new Error("The source and the target are the same database.");
  const report = await importPlans(source, target, args.includes("--apply"));
  for (const c of report.collections) console.log(`${c.name}: ${c.source} in the source, ${c.alreadyHere} already here, ${c.toCopy} to copy.`);
  if (report.status === "already_imported") console.log("Already imported. Nothing was changed.");
  if (report.status === "planned") console.log("Nothing was changed. Add --apply to copy.");
  if (report.status === "done") console.log("Copied and checked. The subscription service now serves these plans.");
  if (report.status === "conflicts") {
    for (const c of report.conflicts.slice(0, 20)) console.error(c);
    console.error(`${report.conflicts.length} disagreement(s). Nothing was changed.`);
    process.exitCode = 2;
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await Promise.all([source.close(), target.close()]);
}
