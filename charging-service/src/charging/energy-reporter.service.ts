/*
 * Sends the energy of stopped sessions to the booking service, and keeps sending until it answers. A reading is stored
 * before it is sent, so neither a restart nor the booking service being away loses it; sending one twice is harmless, as
 * the booking service finishes a session once.
 */
import { Injectable, Logger } from "@nestjs/common";
import { BookingClient } from "../clients/booking/booking.client";
import type { IChargingRecord } from "./domain/charging-record";
import { ChargingRecordRepository } from "./infrastructure/persistence/charging-record.repository";

/** How long one send holds a reading, longer than the call can take. */
const LEASE_MS = 30_000;
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 10 * 60_000;
const BATCH = 50;

@Injectable()
export class EnergyReporterService {
  private readonly logger = new Logger(EnergyReporterService.name);
  private sweeping = false;

  constructor(
    private readonly chargingRecordRepository: ChargingRecordRepository,
    private readonly bookingClient: BookingClient,
  ) {}

  /** Sends this record's reading now, if it is due. Never throws: what fails is tried again later. */
  async deliver(id: IChargingRecord["_id"]): Promise<void> {
    await this.sendOne(id);
  }

  /** Sends every reading that is due. */
  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      for (let i = 0; i < BATCH; i++) if (!(await this.sendOne())) break;
    } catch (e) {
      this.logger.error("Could not send waiting energy readings", e);
    } finally {
      this.sweeping = false;
    }
  }

  /** False when there was nothing due. */
  private async sendOne(id?: IChargingRecord["_id"]): Promise<boolean> {
    const record = await this.chargingRecordRepository.claimDue(new Date(), LEASE_MS, id);
    if (!record) return false;
    try {
      const answer = await this.bookingClient.reportEnergy(record.kind, record.sessionId.toString(), record.consumedKwh ?? 0);
      await this.chargingRecordRepository.settle(record._id, answer.outcome, answer.consumedKwh, answer.reason);
    } catch (e) {
      const delay = Math.min(RETRY_BASE_MS * 2 ** Math.min(record.report.attempts - 1, 10), RETRY_MAX_MS);
      await this.chargingRecordRepository.retryAt(record._id, new Date(Date.now() + delay), (e as Error).message);
    }
    return true;
  }
}
