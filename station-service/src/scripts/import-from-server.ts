/*
 * Brings the stations and favorites the old server's database holds into this service's database, once.
 *
 *   SOURCE_MONGODB_URI=mongodb://.../evspot npm run import:server              says what it would do
 *   SOURCE_MONGODB_URI=mongodb://.../evspot npm run import:server -- --apply   does it
 *
 * MONGODB_URI names this service's database (default station_db on this machine). Back up both databases first.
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
    console.error("Set SOURCE_MONGODB_URI to the old server's database. The only option is --apply.");
    process.exit(1);
  }

  const { url } = databaseConfig() as DatabaseConfig;
  const source = mongoose.createConnection(sourceUri, { autoIndex: false, autoCreate: false });
  const target = mongoose.createConnection(url, { autoIndex: false, autoCreate: false });
  try {
    await Promise.all([source.asPromise(), target.asPromise()]);
    if (source.name === target.name && source.host === target.host && source.port === target.port) throw new Error("The source and the target are the same database.");
    const apply = args.includes("--apply");
    const report = await importFromServer(source.db!, target.db!, { apply });
    console.log(`Stations not here yet: ${report.stations.missing}, copied: ${report.stations.inserted}.`);
    console.log(`Favorites not here yet: ${report.favorites.missing}, copied: ${report.favorites.inserted}.`);
    if (!apply) console.log("Nothing was changed. Add --apply to copy.");
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally {
    await Promise.all([source.close(), target.close()]);
  }
}

void main();
