/*
 * Brings the plans and owners' subscriptions from a MongoDB database into this service's PostgreSQL database, once.
 *
 *   SOURCE_MONGODB_URI=mongodb://.../<database> npm run import:server              says what it would do
 *   SOURCE_MONGODB_URI=mongodb://.../<database> npm run import:server -- --apply   does it
 *
 * The source is the MongoDB database that has them now: this service's former one (subscription_db), the payment service's
 * (payment_db), or the server's (evspot). DATABASE_URL names the PostgreSQL database (default subscription_db on this
 * machine). Back up both first. No name, contact or credential is printed.
 */
import { MongoClient } from "mongodb";
import { closePool, createSchema } from "../config/db";
import { importPlans } from "../services/migration/importPlans";

const args = process.argv.slice(2);
const sourceUri = process.env.SOURCE_MONGODB_URI;
if (!sourceUri || args.some((a) => a !== "--apply")) {
  console.error("Set SOURCE_MONGODB_URI to the database that has the plans now. The only option is --apply.");
  process.exit(1);
}

const source = new MongoClient(sourceUri);
try {
  await source.connect();
  await createSchema();
  const report = await importPlans(source.db(), args.includes("--apply"));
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
  await Promise.all([source.close(), closePool()]);
}
