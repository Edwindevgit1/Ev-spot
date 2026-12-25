import type { ObjectId } from "bson";

/** A physical charger that may report: which place at which station it is, and the hash of its key. */
export interface ICharger {
  _id: ObjectId;
  stationId: ObjectId;
  /** The position in the station's connector list, the number bookings use. */
  chargerIndex: number;
  /** SHA-256 of the key. The key itself is shown once, when it is made, and never stored. */
  keyHash: string;
  createdAt: Date;
  updatedAt: Date;
}

/** The charger a request comes from, by its key. */
export interface ChargerIdentity {
  id: string;
  stationId: string;
  chargerIndex: number;
}
