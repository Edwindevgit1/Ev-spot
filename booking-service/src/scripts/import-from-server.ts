/*
 * One-off: copies the bookings and walk-ins made before the booking service existed from the server's database into this
 * service's. Without them their drivers and owners cannot see or finish them. Says what it would do; `--apply` does it.
 * The source may be the old server's database or the MongoDB database this service used before. The target is PostgreSQL
 * (DATABASE_URL).
 *
 *   SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server
 *   SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply
 */
import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { MongoClient } from "mongodb";
import databaseConfig from "../database/config/database.config";
import { DatabaseService } from "../database/database.service";
import { importFromServer } from "../legacy-import/import-from-server";

async function main(): Promise<void> {
  const unknown = process.argv.slice(2).find((a) => a !== "--apply");
  if (unknown) {
    console.error(`Unknown option: ${unknown}`);
    process.exit(1);
  }
  const apply = process.argv.includes("--apply");
  const sourceUri = process.env.SOURCE_MONGODB_URI;
  if (!sourceUri) {
    console.error("Set SOURCE_MONGODB_URI to the server's database.");
    process.exit(1);
  }

  const source = new MongoClient(sourceUri);
  const database = new DatabaseService(new ConfigService({ database: databaseConfig() }));
  try {
    await source.connect();
    await database.createSchema();
    console.log(`From ${source.db().databaseName} to PostgreSQL${apply ? "" : " (nothing is written without --apply)"}.`);
    for (const r of await importFromServer(database, source.db(), { apply })) {
      console.log(`${r.collection.padEnd(18)} missing=${r.missing} inserted=${r.inserted} refused=${r.refused.length}${r.refused.length ? ` (${r.refused.join(", ")})` : ""}`);
      if (r.refused.length) process.exitCode = 2;
    }
  } catch (e) {
    console.error(`The import stopped: ${e instanceof Error ? e.name : "unknown error"}. It can be run again.`);
    process.exitCode = 1;
  } finally {
    await source.close();
    await database.pool.end();
  }
}

void main();
