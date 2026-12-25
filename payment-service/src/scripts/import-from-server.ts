/*
 * Brings the plan payments, revenue and commissions the server holds into this service's database, once.
 *
 *   SOURCE_MONGODB_URI=mongodb://.../evspot npm run import:server              says what it would do
 *   SOURCE_MONGODB_URI=mongodb://.../evspot npm run import:server -- --apply   does it
 *
 * MONGODB_URI names this service's database (default payment_db on this machine). Back up both databases first. No name,
 * contact or credential is printed.
 */
import "reflect-metadata";
import mongoose from "mongoose";
import databaseConfig from "../database/config/database.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import { importFromServer } from "../legacy-import/import-from-server";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const sourceUri = process.env.SOURCE_MONGODB_URI;
  if (!sourceUri || args.some((a) => a !== "--apply")) {
    console.error("Set SOURCE_MONGODB_URI to the server's database. The only option is --apply.");
    process.exit(1);
  }

  const source = mongoose.createConnection(sourceUri, { autoIndex: false, autoCreate: false });
  const target = mongoose.createConnection((databaseConfig() as DatabaseConfig).url, { autoIndex: false, autoCreate: false });
  try {
    await Promise.all([source.asPromise(), target.asPromise()]);
    if (source.name === target.name && source.host === target.host && source.port === target.port) throw new Error("The source and the target are the same database.");
    const report = await importFromServer(source, target, args.includes("--apply"));
    for (const c of report.collections) {
      const money = c.totalPaise === undefined ? "" : ` Total ₹${(c.totalPaise / 100).toFixed(2)}.`;
      console.log(`${c.name}: ${c.server} on the server, ${c.alreadyHere} already here, ${c.toCopy} to copy.${money}`);
    }
    if (report.status === "already_imported") console.log("Already imported. Nothing was changed.");
    if (report.status === "planned") console.log("Nothing was changed. Add --apply to copy.");
    if (report.status === "done") console.log("Copied and checked. The payment service now serves these records.");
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
}

void main();
