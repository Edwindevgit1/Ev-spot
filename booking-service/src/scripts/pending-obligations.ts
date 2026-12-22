/*
 * Lists what bookings and walk-ins still owe (refunds, owner payouts, payment claims, unanswered bookings) and which of them
 * are stuck. Read only: it writes nothing, and builds no index or collection. No amounts, names or credentials are printed.
 * The booking fees the wallet holds are asked of the EV Spot server, so it must be running.
 *
 *   npm run obligations:report
 *   npm run obligations:report -- --stuck-after=60 --stuck-only --json
 *
 * Exit code 2 when something is stuck (for a scheduled check to alert on), 0 otherwise, 1 when the report could not be made.
 */
import mongoose from "mongoose";
import { listPendingObligations } from "../modules/payment/pendingObligations";

const args = process.argv.slice(2);
const after = Number(args.find((a) => a.startsWith("--stuck-after="))?.split("=")[1] ?? 15);
if (!Number.isFinite(after) || after < 0) {
  console.error("--stuck-after takes a number of minutes.");
  process.exit(1);
}

try {
  await mongoose.connect(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/booking_db", { autoIndex: false, autoCreate: false });
  const all = await listPendingObligations(new Date(), after * 60_000);
  const items = args.includes("--stuck-only") ? all.filter((i) => i.stuck) : all;
  if (args.includes("--json")) console.log(JSON.stringify(items));
  else {
    for (const i of items) {
      console.log(
        `${i.stuck ? "STUCK" : "  -  "} ${i.obligation.padEnd(18)} ${i.entity.padEnd(7)} ${i.id}  age=${i.ageMinutes ?? "?"}m attempts=${i.attempts}` +
          `${i.lastAttemptAt ? ` last=${i.lastAttemptAt.toISOString()}` : ""}${i.lastError ? `  ${i.lastError}` : ""}`,
      );
    }
    console.log(`${all.length} open, ${all.filter((i) => i.stuck).length} stuck (database: ${mongoose.connection.name}).`);
  }
  process.exitCode = all.some((i) => i.stuck) ? 2 : 0;
} catch (e) {
  console.error(`The report could not be made: ${e instanceof Error ? e.name : "unknown error"}.`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
