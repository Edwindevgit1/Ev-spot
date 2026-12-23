/*
 * Bookings used to live in the old server's database. A booking fee the wallet holds for one that has not been brought
 * over looks abandoned: there is no booking here for it, so the sweep would give the money back. Until the older bookings
 * are known to be here, no held fee is swept.
 */
import { BookingMeta, READY_ID } from "@/models/bookingMeta.model";
import { Logger } from "@/shared/utils/logger";

export class ImportGate {
  private _ready = false;
  private _warned = false;

  constructor(
    /** LEGACY_DATA=none: the operator says there was never an older database. */
    private _noLegacyData: boolean,
  ) {}

  async isReady(): Promise<boolean> {
    if (this._ready) return true;
    if (!(await BookingMeta.exists({ _id: READY_ID }))) {
      if (!this._noLegacyData) {
        if (!this._warned) Logger.warn("Held booking fees are not swept: run `npm run import:server`, or set LEGACY_DATA=none if there was never an older database");
        this._warned = true;
        return false;
      }
      await BookingMeta.updateOne({ _id: READY_ID }, { $setOnInsert: { source: "fresh", at: new Date() } }, { upsert: true });
    }
    return (this._ready = true);
  }
}
