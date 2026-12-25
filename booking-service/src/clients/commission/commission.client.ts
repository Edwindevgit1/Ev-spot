import type { ObjectId } from "bson";

/** The parts of a booking or walk-in the commission needs. */
export interface CommissionSession {
  _id: ObjectId;
  sessionKind?: "booking" | "walk_in";
  ownerId?: ObjectId;
  stationId: ObjectId;
  userId: ObjectId;
}

export interface ICommissionRecord {
  _id: ObjectId;
  bookingId: ObjectId;
  grossPaise: number;
  commissionPercent: number;
  ownerNetPaise: number;
  commissionPaise: number;
}

/** What this service asks of the payment service: the platform commission. One record per session, so every call is safe to repeat. */
export abstract class CommissionClient {
  abstract split(session: CommissionSession, grossPaise: number): Promise<{ netPaise: number; record: ICommissionRecord | null; alreadyProcessed: boolean }>;

  abstract decideFor(session: CommissionSession, grossPaise: number): Promise<{ netPaise: number; record: ICommissionRecord | null }>;

  abstract findFor(sessionId: ObjectId | string): Promise<ICommissionRecord | null>;

  abstract markCredited(recordId: ObjectId, walletTransactionId: string | null): Promise<void>;
}
