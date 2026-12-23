import { ObjectId } from "bson";
import { pool } from "@/config/db";
import { type IChargingRecord, type IReading, MAX_READINGS, type ReportState, type SessionKind } from "@/models/chargingRecord.model";
import { recordFrom, type RecordRow, STOP_COLUMNS } from "./chargingRecord.rows";

export class ChargingRecordRepository {
  private async many(sql: string, values: unknown[]): Promise<IChargingRecord[]> {
    return (await pool().query<RecordRow>(sql, values)).rows.map(recordFrom);
  }

  private async one(sql: string, values: unknown[]): Promise<IChargingRecord | null> {
    return (await this.many(sql, values))[0] ?? null;
  }

  async create(data: Partial<IChargingRecord>): Promise<IChargingRecord> {
    const columns: [string, unknown][] = [
      ["id", new ObjectId().toHexString()],
      ["charger_id", String(data.chargerId)],
      ["station_id", String(data.stationId)],
      ["charger_index", data.chargerIndex],
      ["kind", data.kind],
      ["session_id", String(data.sessionId)],
      ["user_id", String(data.userId)],
      ["owner_id", String(data.ownerId)],
      ["station_name", data.stationName],
      ["charger_label", data.chargerLabel],
      ["battery_kwh", data.batteryKwh ?? null],
      ["expected_kwh", data.expectedKwh ?? null],
      ["status", data.status],
      ["meter_start_wh", data.meterStartWh],
      ["last_meter_wh", data.lastMeterWh],
      ["power_kw", data.powerKw ?? null],
      ["soc_percent", data.socPercent ?? null],
      ["readings", JSON.stringify(data.readings ?? [])],
      ["started_at", data.startedAt],
      ["last_reading_at", data.lastReadingAt],
      ["report_state", data.report?.state],
      ["report_attempts", data.report?.attempts ?? 0],
    ];
    return (await this.one(
      `INSERT INTO charging_records (${columns.map(([c]) => c).join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`,
      columns.map(([, v]) => v),
    ))!;
  }

  async byId(id: IChargingRecord["_id"]): Promise<IChargingRecord | null> {
    return await this.one("SELECT * FROM charging_records WHERE id = $1", [String(id)]);
  }

  /** The record this charger is writing now. */
  async activeFor(chargerId: string): Promise<IChargingRecord | null> {
    return await this.one("SELECT * FROM charging_records WHERE charger_id = $1 AND status = 'charging'", [chargerId]);
  }

  async latestFor(chargerId: string): Promise<IChargingRecord | null> {
    return await this.one("SELECT * FROM charging_records WHERE charger_id = $1 ORDER BY started_at DESC LIMIT 1", [chargerId]);
  }

  async hasUnsent(kind: SessionKind, sessionId: string): Promise<boolean> {
    return !!(await this.one("SELECT * FROM charging_records WHERE kind = $1 AND session_id = $2 AND report_state = 'pending' LIMIT 1", [kind, sessionId]));
  }

  /** Adds a reading to a session still charging. One older than what is stored changes nothing. */
  async addReading(id: IChargingRecord["_id"], reading: IReading): Promise<void> {
    await pool().query(
      `UPDATE charging_records SET last_meter_wh = $2, last_reading_at = $3, power_kw = coalesce($4, power_kw), soc_percent = coalesce($5, soc_percent),
         -- The newest readings are kept, this one last.
         readings = (SELECT coalesce(jsonb_agg(r ORDER BY n), '[]') FROM jsonb_array_elements(readings || $6::jsonb) WITH ORDINALITY AS t(r, n)
                     WHERE n > jsonb_array_length(readings) + 1 - $7::int),
         updated_at = now()
       WHERE id = $1 AND status = 'charging' AND last_meter_wh <= $2`,
      [String(id), reading.meterWh, reading.at, reading.powerKw ?? null, reading.socPercent ?? null, JSON.stringify([reading]), MAX_READINGS],
    );
  }

  /** Stops a session that is still charging. Null when something else stopped it first. */
  async stop(id: IChargingRecord["_id"], set: Record<string, unknown>): Promise<IChargingRecord | null> {
    const values: unknown[] = [String(id)];
    const changes = Object.entries(set).map(([field, value]) => {
      const column = STOP_COLUMNS[field];
      if (!column) throw new Error(`Cannot set ${field}`);
      return `${column} = $${values.push(value ?? null)}`;
    });
    return await this.one(`UPDATE charging_records SET ${["status = 'stopped'", ...changes, "updated_at = now()"].join(", ")} WHERE id = $1 AND status = 'charging' RETURNING *`, values);
  }

  /**
   * Takes one reading that is due to be sent, and puts its next try `leaseMs` ahead, so nothing else sends it meanwhile.
   * With `id`, only that one.
   */
  async claimDue(now: Date, leaseMs: number, id?: IChargingRecord["_id"]): Promise<IChargingRecord | null> {
    // A row another worker is claiming is passed over, not waited for.
    return await this.one(
      `UPDATE charging_records SET report_next_attempt_at = $2, report_attempts = report_attempts + 1, updated_at = now()
       WHERE id = (SELECT id FROM charging_records WHERE report_state = 'pending' AND report_next_attempt_at <= $1 AND ($3::text IS NULL OR id = $3)
                   ORDER BY report_next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
      [now, new Date(now.getTime() + leaseMs), id ? String(id) : null],
    );
  }

  async settle(id: IChargingRecord["_id"], state: ReportState, bookedKwh?: number, reason?: string): Promise<void> {
    await pool().query(
      `UPDATE charging_records SET report_state = $2, report_booked_kwh = coalesce($3, report_booked_kwh), report_reason = coalesce($4, report_reason),
         report_next_attempt_at = NULL, updated_at = now()
       WHERE id = $1 AND report_state = 'pending'`,
      [String(id), state, bookedKwh ?? null, reason || null],
    );
  }

  async retryAt(id: IChargingRecord["_id"], at: Date, reason: string): Promise<void> {
    await pool().query("UPDATE charging_records SET report_next_attempt_at = $2, report_reason = $3, updated_at = now() WHERE id = $1 AND report_state = 'pending'", [String(id), at, reason]);
  }

  /** The newest record of a session, only for its driver or the station's owner. Without its readings. */
  async forSession(kind: SessionKind, sessionId: string, accountId: string): Promise<IChargingRecord | null> {
    const record = await this.one("SELECT * FROM charging_records WHERE kind = $1 AND session_id = $2 AND (user_id = $3 OR owner_id = $3) ORDER BY started_at DESC LIMIT 1", [
      kind,
      sessionId,
      accountId,
    ]);
    return record ? { ...record, readings: [] } : null;
  }

  async listForOwner(ownerId: string): Promise<IChargingRecord[]> {
    return (await this.many("SELECT * FROM charging_records WHERE owner_id = $1 ORDER BY started_at DESC LIMIT 100", [ownerId])).map((r) => ({ ...r, readings: [] }));
  }
}
