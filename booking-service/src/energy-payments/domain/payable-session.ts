import type { ObjectId } from "bson";
import type { IRecord } from "../../utils/types/record.type";
import type { IEnergyPayment, IEnergyPayout } from "./energy-payment";

/** What a driver can pay the energy of. */
export const SESSION_KINDS = ["booking", "walk_in"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/** The part of a booking or a walk-in that paying for its energy reads. */
export interface PayableSession extends IRecord {
  userId: ObjectId;
  ownerId?: ObjectId;
  stationId: ObjectId;
  status: string;
  stationName: string;
  carLabel: string;
  tariffPaisePerKwh?: number;
  consumedKwh?: number;
  consumedPaise?: number;
  payment?: IEnergyPayment;
  payout?: IEnergyPayout;
}
