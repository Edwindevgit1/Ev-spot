import { ChargingRecord, type IChargingRecord, type IReading, MAX_READINGS, type ReportState, type SessionKind } from "@/models/chargingRecord.model";

export class ChargingRecordRepository {
  async create(data: Partial<IChargingRecord>): Promise<IChargingRecord> {
    return await ChargingRecord.create(data);
  }

  async byId(id: IChargingRecord["_id"]): Promise<IChargingRecord | null> {
    return await ChargingRecord.findById(id);
  }

  /** The record this charger is writing now. */
  async activeFor(chargerId: string): Promise<IChargingRecord | null> {
    return await ChargingRecord.findOne({ chargerId, status: "charging" });
  }

  async latestFor(chargerId: string): Promise<IChargingRecord | null> {
    return await ChargingRecord.findOne({ chargerId }).sort({ startedAt: -1 });
  }

  async hasUnsent(kind: SessionKind, sessionId: string): Promise<boolean> {
    return !!(await ChargingRecord.exists({ kind, sessionId, "report.state": "pending" }));
  }

  /** Adds a reading to a session still charging. One older than what is stored changes nothing. */
  async addReading(id: IChargingRecord["_id"], reading: IReading): Promise<void> {
    await ChargingRecord.updateOne(
      { _id: id, status: "charging", lastMeterWh: { $lte: reading.meterWh } },
      {
        $set: {
          lastMeterWh: reading.meterWh,
          lastReadingAt: reading.at,
          ...(reading.powerKw !== undefined ? { powerKw: reading.powerKw } : {}),
          ...(reading.socPercent !== undefined ? { socPercent: reading.socPercent } : {}),
        },
        $push: { readings: { $each: [reading], $slice: -MAX_READINGS } },
      },
    );
  }

  /** Stops a session that is still charging. Null when something else stopped it first. */
  async stop(id: IChargingRecord["_id"], set: Record<string, unknown>): Promise<IChargingRecord | null> {
    return await ChargingRecord.findOneAndUpdate({ _id: id, status: "charging" }, { $set: { status: "stopped", ...set } }, { returnDocument: "after" });
  }

  /**
   * Takes one reading that is due to be sent, and puts its next try `leaseMs` ahead, so nothing else sends it meanwhile.
   * With `id`, only that one.
   */
  async claimDue(now: Date, leaseMs: number, id?: IChargingRecord["_id"]): Promise<IChargingRecord | null> {
    return await ChargingRecord.findOneAndUpdate(
      { ...(id ? { _id: id } : {}), "report.state": "pending", "report.nextAttemptAt": { $lte: now } },
      { $set: { "report.nextAttemptAt": new Date(now.getTime() + leaseMs) }, $inc: { "report.attempts": 1 } },
      { returnDocument: "after", sort: { "report.nextAttemptAt": 1 } },
    );
  }

  async settle(id: IChargingRecord["_id"], state: ReportState, bookedKwh?: number, reason?: string): Promise<void> {
    await ChargingRecord.updateOne(
      { _id: id, "report.state": "pending" },
      { $set: { "report.state": state, ...(bookedKwh !== undefined ? { "report.bookedKwh": bookedKwh } : {}), ...(reason ? { "report.reason": reason } : {}) }, $unset: { "report.nextAttemptAt": 1 } },
    );
  }

  async retryAt(id: IChargingRecord["_id"], at: Date, reason: string): Promise<void> {
    await ChargingRecord.updateOne({ _id: id, "report.state": "pending" }, { $set: { "report.nextAttemptAt": at, "report.reason": reason } });
  }

  /** The newest record of a session, only for its driver or the station's owner. */
  async forSession(kind: SessionKind, sessionId: string, accountId: string): Promise<IChargingRecord | null> {
    return await ChargingRecord.findOne({ kind, sessionId, $or: [{ userId: accountId }, { ownerId: accountId }] })
      .select("-readings")
      .sort({ startedAt: -1 });
  }

  async listForOwner(ownerId: string): Promise<IChargingRecord[]> {
    return await ChargingRecord.find({ ownerId }).select("-readings").sort({ startedAt: -1 }).limit(100);
  }
}
