import type { IChargingRecord, IReading, ReportState, SessionKind } from "../../domain/charging-record";

/** The energy records. */
export abstract class ChargingRecordRepository {
  abstract create(data: Partial<IChargingRecord>): Promise<IChargingRecord>;

  abstract byId(id: IChargingRecord["_id"]): Promise<IChargingRecord | null>;

  /** The record this charger is writing now. */
  abstract activeFor(chargerId: string): Promise<IChargingRecord | null>;

  abstract latestFor(chargerId: string): Promise<IChargingRecord | null>;

  abstract hasUnsent(kind: SessionKind, sessionId: string): Promise<boolean>;

  /** Adds a reading to a session still charging. One older than what is stored changes nothing. */
  abstract addReading(id: IChargingRecord["_id"], reading: IReading): Promise<void>;

  /** Stops a session that is still charging. Null when something else stopped it first. */
  abstract stop(id: IChargingRecord["_id"], set: Record<string, unknown>): Promise<IChargingRecord | null>;

  /**
   * Takes one reading that is due to be sent, and puts its next try `leaseMs` ahead, so nothing else sends it meanwhile.
   * With `id`, only that one.
   */
  abstract claimDue(now: Date, leaseMs: number, id?: IChargingRecord["_id"]): Promise<IChargingRecord | null>;

  abstract settle(id: IChargingRecord["_id"], state: ReportState, bookedKwh?: number, reason?: string): Promise<void>;

  abstract retryAt(id: IChargingRecord["_id"], at: Date, reason: string): Promise<void>;

  /** The newest record of a session, only for its driver or the station's owner. Without its readings. */
  abstract forSession(kind: SessionKind, sessionId: string, accountId: string): Promise<IChargingRecord | null>;

  abstract listForOwner(ownerId: string): Promise<IChargingRecord[]>;
}
