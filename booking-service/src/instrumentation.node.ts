import ConnectDB from "@/config/db";
import { getDependencies } from "@/config/dependencies";
import { getEnv } from "@/config/env";
import { Booking } from "@/modules/booking/models/booking.model";
import { BookingRequest } from "@/modules/booking/models/bookingRequest.model";
import { ensureEnergyPaymentIndexes } from "@/modules/payment/energyPayment.indexes";
import { ensureWalkInIndexes } from "@/modules/walkin/models/walkIn.model";
import { Logger } from "@/shared/utils/logger";

/** Fail fast: a service with a bad environment, or without its database or unique indexes, must not take traffic. */
export async function start(): Promise<void> {
  try {
    getEnv();
  } catch (e) {
    // The logger needs the environment too.
    console.error((e as Error).message);
    process.exit(1);
  }
  try {
    await new ConnectDB().connect();
    // One booking per charger slot, one hour per driver, one record per request key: all rest on these indexes.
    await Booking.syncIndexes();
    await BookingRequest.init();
    await ensureWalkInIndexes();
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  // The sweeps' indexes for energy payments. A gap only makes a sweep slower, so it is logged, never fatal.
  await ensureEnergyPaymentIndexes()
    .then((missing) => missing.length > 0 && Logger.warn("Energy payment indexes are missing", { missing }))
    .catch((e) => Logger.warn("Could not build the energy payment indexes", e));
  const deps = getDependencies();
  for (const job of deps.jobs()) job.start();
  // Records the server has not taken yet (it was down, or this process stopped half way) are sent again.
  deps.mirrorSync.start(getEnv().SYNC_INTERVAL_MS);
  void deps.mirrorSync.flush();
}
