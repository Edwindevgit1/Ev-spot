/*
 * Brings the cars and undelivered notices the old server's database holds into this service, once.
 *
 *   SOURCE_MONGODB_URI=mongodb://.../evspot npm run import:server              says what it would do
 *   SOURCE_MONGODB_URI=mongodb://.../evspot npm run import:server -- --apply   does it
 *
 * MONGODB_URI names this service's database (default user_db on this machine). Sending the notices needs a running
 * notification service (NOTIFICATION_SERVICE_URL) and the services' INTERNAL_SERVICE_KEY. Back up both databases first.
 */
import mongoose from "mongoose";
import { getEnv } from "@/config/env";
import { NotificationClient } from "@/services/clients/notification.client";
import { importFromServer } from "@/services/migration/importFromServer";

const args = process.argv.slice(2);
const sourceUri = process.env.SOURCE_MONGODB_URI;
if (!sourceUri || args.some((a) => a !== "--apply")) {
  console.error("Set SOURCE_MONGODB_URI to the old server's database. The only option is --apply.");
  process.exit(1);
}

const env = getEnv();
const source = mongoose.createConnection(sourceUri, { autoIndex: false, autoCreate: false });
const target = mongoose.createConnection(env.MONGODB_URI, { autoIndex: false, autoCreate: false });
try {
  await Promise.all([source.asPromise(), target.asPromise()]);
  if (source.name === target.name && source.host === target.host && source.port === target.port) throw new Error("The source and the target are the same database.");
  const apply = args.includes("--apply");
  const report = await importFromServer(source.db!, target.db!, new NotificationClient(env.NOTIFICATION_SERVICE_URL, env.INTERNAL_SERVICE_KEY), { apply });
  console.log(`Cars not here yet: ${report.cars.missing}, copied: ${report.cars.inserted}.`);
  console.log(`Notices waiting: ${report.notices.waiting}, delivered: ${report.notices.delivered}.`);
  if (!apply) console.log("Nothing was changed. Add --apply to copy.");
  else if (report.notices.delivered < report.notices.waiting) process.exitCode = 1;
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await Promise.all([source.close(), target.close()]);
}
