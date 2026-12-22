/*
 * Sends the energy of stopped sessions to the booking service, and keeps sending until it answers. A reading is stored
 * before it is sent, so neither a restart nor the booking service being away loses it; sending one twice is harmless, as
 * the booking service finishes a session once.
 */
import type { IBookingClient } from "@/interfaces/service/clients/IBookingClient";
import type { IChargingRecord } from "@/models/chargingRecord.model";
import type { ChargingRecordRepository } from "@/repositories/chargingRecord.repository";
import { Logger } from "@/utils/logger";

/** How long one send holds a reading, longer than the call can take. */
const LEASE_MS = 30_000;
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 10 * 60_000;
const BATCH = 50;

export class EnergyReporter {
  private _timer?: ReturnType<typeof setInterval>;
  private _sweeping = false;

  constructor(
    private _records: ChargingRecordRepository,
    private _booking: IBookingClient,
    private _now: () => Date = () => new Date(),
  ) {}

  /** Sends this record's reading now, if it is due. Never throws: what fails is tried again later. */
  async deliver(id: IChargingRecord["_id"]): Promise<void> {
    await this.sendOne(id);
  }

  /** Sends every reading that is due. */
  async sweep(): Promise<void> {
    if (this._sweeping) return;
    this._sweeping = true;
    try {
      for (let i = 0; i < BATCH; i++) if (!(await this.sendOne())) break;
    } catch (e) {
      Logger.error("Could not send waiting energy readings", e);
    } finally {
      this._sweeping = false;
    }
  }

  start(intervalMs: number): void {
    if (intervalMs <= 0 || this._timer) return;
    this._timer = setInterval(() => void this.sweep(), intervalMs);
    this._timer.unref();
  }

  stop(): void {
    clearInterval(this._timer);
    this._timer = undefined;
  }

  /** False when there was nothing due. */
  private async sendOne(id?: IChargingRecord["_id"]): Promise<boolean> {
    const record = await this._records.claimDue(this._now(), LEASE_MS, id);
    if (!record) return false;
    try {
      const answer = await this._booking.reportEnergy(record.kind, record.sessionId.toString(), record.consumedKwh ?? 0);
      await this._records.settle(record._id, answer.outcome, answer.consumedKwh, answer.reason);
    } catch (e) {
      const delay = Math.min(RETRY_BASE_MS * 2 ** Math.min(record.report.attempts - 1, 10), RETRY_MAX_MS);
      await this._records.retryAt(record._id, new Date(this._now().getTime() + delay), (e as Error).message);
    }
    return true;
  }
}
