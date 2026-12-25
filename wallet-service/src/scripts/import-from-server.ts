/*
 * Brings the wallets a MongoDB database holds into this service's PostgreSQL database, once.
 *
 *   SOURCE_MONGODB_URI=mongodb://.../evspot npm run import:server              says what it would do
 *   SOURCE_MONGODB_URI=mongodb://.../evspot npm run import:server -- --apply   does it
 *
 * SOURCE_MONGODB_URI may name the old server's database (evspot) or this service's former one (wallet_db). DATABASE_URL
 * names the PostgreSQL database (default wallet_db on this machine). Back up both first. No name, contact or credential is
 * printed.
 */
import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { MongoClient } from "mongodb";
import databaseConfig from "../database/config/database.config";
import { DatabaseService } from "../database/database.service";
import { importFromServer } from "../legacy-import/import-from-server";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const sourceUri = process.env.SOURCE_MONGODB_URI;
  if (!sourceUri || args.some((a) => a !== "--apply")) {
    console.error("Set SOURCE_MONGODB_URI to the MongoDB database to copy from. The only option is --apply.");
    process.exit(1);
  }

  const source = new MongoClient(sourceUri);
  const database = new DatabaseService(new ConfigService({ database: databaseConfig() }));
  try {
    await source.connect();
    await database.createSchema();
    const report = await importFromServer(database, source.db(), args.includes("--apply"));
    const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;
    console.log(`Wallets: ${report.wallets.server} on the server, ${report.wallets.alreadyHere} already here, ${report.wallets.toCopy} to copy. Balances total ${rupees(report.balancePaise)}.`);
    console.log(`History lines: ${report.lines.server} on the server, ${report.lines.alreadyHere} already here, ${report.lines.toCopy} to copy.`);
    if (report.status === "already_imported") console.log("Already imported. Nothing was changed.");
    if (report.status === "planned") console.log("Nothing was changed. Add --apply to copy.");
    if (report.status === "done") console.log("Copied and checked. The wallet service now serves these balances.");
    if (report.status === "conflicts") {
      for (const c of report.conflicts.slice(0, 20)) console.error(c);
      console.error(`${report.conflicts.length} disagreement(s). Nothing was changed.`);
      process.exitCode = 2;
    }
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally {
    await Promise.all([source.close(), database.pool.end()]);
  }
}

void main();
