/*
 * Which chargers may report. Run by whoever operates EV Spot, against the charging service's database.
 *
 *   npm run charger -- register <stationId> <chargerIndex>   prints a new key, once (registering again replaces it)
 *   npm run charger -- remove <stationId> <chargerIndex>
 *   npm run charger -- list
 *
 * <chargerIndex> is the charger's place in the station's connector list, starting at 0: the number bookings use.
 */
import mongoose from "mongoose";
import { Charger } from "../models/charger.model";
import { ChargerRepository } from "../repositories/charger.repository";
import { hashChargerKey, newChargerKey } from "../services/charger/chargerKeys";

const usage = () => {
  console.error("Usage: npm run charger -- register|remove <stationId> <chargerIndex>, or: npm run charger -- list");
  process.exit(1);
};

const [command, stationId = "", index = ""] = process.argv.slice(2);
const needsCharger = command === "register" || command === "remove";
if (!needsCharger && command !== "list") usage();
if (needsCharger && (!/^[a-f0-9]{24}$/.test(stationId) || !/^\d{1,2}$/.test(index))) usage();

const chargers = new ChargerRepository();
try {
  await mongoose.connect(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/charging_db");
  await Charger.init();
  if (command === "register") {
    const key = newChargerKey();
    await chargers.save(stationId, Number(index), hashChargerKey(key));
    console.log(`Key of charger ${index} at station ${stationId}. It is shown only now:\n${key}`);
  } else if (command === "remove") {
    console.log((await chargers.remove(stationId, Number(index))) ? "Removed." : "No such charger.");
  } else {
    for (const c of await chargers.list()) console.log(`station ${c.stationId.toString()}  charger ${c.chargerIndex}  registered ${c.createdAt.toISOString()}`);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
