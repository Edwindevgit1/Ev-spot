/*
 * Lists paid plan payments that have no platform revenue line, and with --apply adds the line for those whose plan shows the
 * payment activated it. Without --apply it only reads. Record ids and amounts only.
 *
 *   npm run revenue:recover                 (add -- --apply to write)
 *
 * The plans are the subscription service's, so it must be running: SUBSCRIPTION_SERVICE_URL and INTERNAL_SERVICE_KEY.
 */
import mongoose from "mongoose";
import { getEnv } from "../config/env";
import { SubscriptionClient } from "../services/clients/subscription.client";
import { recoverRevenue } from "../services/payment/revenueRecovery";

const args = process.argv.slice(2);
// A misspelt option must not quietly do something else.
const unknown = args.find((a) => a !== "--apply");
if (unknown) {
  console.error(`Unknown option: ${unknown}`);
  process.exit(1);
}
const apply = args.includes("--apply");

try {
  await mongoose.connect(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/payment_db", { autoIndex: false, autoCreate: false });
  const env = getEnv();
  const { proven, unproven, added } = await recoverRevenue({ apply, plans: new SubscriptionClient(env.SUBSCRIPTION_SERVICE_URL, env.INTERNAL_SERVICE_KEY) });
  const show = (label: string, l: (typeof unproven)[number], note = "") =>
    console.log(`${label.padEnd(9)} paymentId=${l.paymentId} ownerId=${l.ownerId} amount=₹${(l.amountPaise / 100).toFixed(2)} mode=${l.mode ?? "unclassified"}${note}`);
  for (const l of proven) show("PROVEN", l, ` evidence=${l.evidence}`);
  for (const l of unproven) show("UNPROVEN", l);
  console.log(
    `${proven.length} can be recovered, ${unproven.length} have no proof of activation and are left alone. ` +
      (apply ? `${added} revenue lines added.` : "Nothing was written; run again with --apply to add them.") +
      ` (database: ${mongoose.connection.name})`,
  );
} catch (e) {
  // Only the error's kind is printed for database errors: their messages can name the server or the user.
  console.error(e instanceof Error && e.name === "Error" ? e.message : `Recovery could not run: ${e instanceof Error ? e.name : "unknown error"}.`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
