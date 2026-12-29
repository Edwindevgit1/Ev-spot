/*
 * What a charger reports (start, meter readings, stop) becomes an energy record. The booking service stays the one that
 * says who is on a charger: a charger cannot start a session, it can only record one the station has started.
 */
import { HttpStatus, Injectable } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { CHARGING_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { ChargerIdentity } from "../chargers/domain/charger";
import { BookingClient, type ChargerSession } from "../clients/booking/booking.client";
import { type IChargingRecord, kwhBetween, type SessionKind } from "./domain/charging-record";
import { ChargingRecordRepository } from "./infrastructure/persistence/charging-record.repository";
import { EnergyReporterService } from "./energy-reporter.service";

/** The most one session can take, the same limit the booking service puts on an entry. */
export const MAX_SESSION_WH = 1_000_000;

export interface Reading {
  meterWh: number;
  powerKw?: number;
  socPercent?: number;
}

const conflict = (message: string, code: string) => new AppError(message, HttpStatus.CONFLICT, code);
const notCharging = () => conflict(CHARGING_MESSAGES.NOT_CHARGING, ERROR_CODES.NOT_CHARGING);

const isSession = (record: IChargingRecord, session: ChargerSession) => record.kind === session.kind && record.sessionId.toString() === session.id;

@Injectable()
export class ChargingService {
  constructor(
    private readonly chargingRecordRepository: ChargingRecordRepository,
    private readonly bookingClient: BookingClient,
    private readonly energyReporterService: EnergyReporterService,
  ) {}

  /** Starts recording the session in progress on this charger. Sending it again answers with the same record. */
  async start(charger: ChargerIdentity, reading: Reading): Promise<IChargingRecord> {
    const session = await this.bookingClient.sessionOnCharger(charger.stationId, charger.chargerIndex);
    if (!session) throw conflict(CHARGING_MESSAGES.NO_SESSION, ERROR_CODES.NO_SESSION);

    const active = await this.chargingRecordRepository.activeFor(charger.id);
    if (active) {
      if (isSession(active, session)) return active;
      // The charger never said stop for the one before. Its session is over, or this one could not have started.
      await this.chargingRecordRepository.stop(active._id, {
        stoppedAt: new Date(),
        consumedKwh: kwhBetween(active.meterStartWh, active.lastMeterWh),
        "report.state": "abandoned",
      });
    }
    // Sending a second reading before the first arrives could finish the session with the wrong one.
    if (await this.chargingRecordRepository.hasUnsent(session.kind, session.id)) throw conflict(CHARGING_MESSAGES.REPORT_PENDING, ERROR_CODES.REPORT_PENDING);

    const now = new Date();
    try {
      return await this.chargingRecordRepository.create({
        chargerId: charger.id as unknown as IChargingRecord["chargerId"],
        stationId: charger.stationId as unknown as IChargingRecord["stationId"],
        chargerIndex: charger.chargerIndex,
        kind: session.kind,
        sessionId: session.id as unknown as IChargingRecord["sessionId"],
        userId: session.userId as unknown as IChargingRecord["userId"],
        ownerId: session.ownerId as unknown as IChargingRecord["ownerId"],
        stationName: session.stationName,
        chargerLabel: session.chargerLabel,
        ...(session.batteryKwh !== undefined ? { batteryKwh: session.batteryKwh } : {}),
        ...(session.expectedKwh !== undefined ? { expectedKwh: session.expectedKwh } : {}),
        status: "charging",
        meterStartWh: reading.meterWh,
        lastMeterWh: reading.meterWh,
        ...(reading.socPercent !== undefined ? { socPercent: reading.socPercent } : {}),
        startedAt: now,
        lastReadingAt: now,
        report: { state: "none", attempts: 0 },
      });
    } catch (e) {
      // The same start arrived twice at once, and the other one was first.
      if ((e as { code?: string }).code !== "23505") throw e;
      const first = await this.chargingRecordRepository.activeFor(charger.id);
      if (first && isSession(first, session)) return first;
      throw conflict(CHARGING_MESSAGES.REPORT_PENDING, ERROR_CODES.REPORT_PENDING);
    }
  }

  async meter(charger: ChargerIdentity, reading: Reading): Promise<IChargingRecord> {
    const active = await this.chargingRecordRepository.activeFor(charger.id);
    if (!active) throw notCharging();
    this.check(active, reading.meterWh);
    await this.chargingRecordRepository.addReading(active._id, { at: new Date(), ...reading });
    // The next driver's slot has begun: the session ends on this reading, and the answer tells the charger to stop.
    if (await this.timeIsUp(charger, active)) return await this.stop(charger, reading);
    return (await this.chargingRecordRepository.byId(active._id))!;
  }

  /** Ends the record and sends its energy to the booking service. Sending it again answers with the same record. */
  async stop(charger: ChargerIdentity, reading: Reading): Promise<IChargingRecord> {
    const active = await this.chargingRecordRepository.activeFor(charger.id);
    if (!active) {
      const last = await this.chargingRecordRepository.latestFor(charger.id);
      if (last?.meterStopWh === reading.meterWh) return last;
      throw notCharging();
    }
    this.check(active, reading.meterWh);
    const now = new Date();
    const lastMeterWh = Math.max(active.lastMeterWh, reading.meterWh);
    const stopped = await this.chargingRecordRepository.stop(active._id, {
      meterStopWh: reading.meterWh,
      lastMeterWh,
      lastReadingAt: now,
      stoppedAt: now,
      consumedKwh: kwhBetween(active.meterStartWh, lastMeterWh),
      ...(reading.socPercent !== undefined ? { socPercent: reading.socPercent } : {}),
      powerKw: 0,
      "report.state": "pending",
      "report.nextAttemptAt": now,
    });
    if (stopped) await this.energyReporterService.deliver(active._id);
    return (await this.chargingRecordRepository.byId(active._id))!;
  }

  /** The record of a session, for its driver or the station's owner. Null when no charger recorded it. */
  async forSession(accountId: string, kind: SessionKind, sessionId: string): Promise<IChargingRecord | null> {
    return await this.chargingRecordRepository.forSession(kind, sessionId, accountId);
  }

  async listForOwner(ownerId: string): Promise<IChargingRecord[]> {
    return await this.chargingRecordRepository.listForOwner(ownerId);
  }

  /** A booking service that does not answer never ends a session. */
  private async timeIsUp(charger: ChargerIdentity, record: IChargingRecord): Promise<boolean> {
    const session = await this.bookingClient.sessionOnCharger(charger.stationId, charger.chargerIndex).catch(() => null);
    return !!session?.stopBy && isSession(record, session) && Date.parse(session.stopBy) <= Date.now();
  }

  private check(record: IChargingRecord, meterWh: number): void {
    const refuse = (message: string) => new AppError(message, HttpStatus.BAD_REQUEST, ERROR_CODES.METER_INVALID);
    if (meterWh < record.meterStartWh) throw refuse(CHARGING_MESSAGES.METER_BELOW_START);
    if (meterWh - record.meterStartWh > MAX_SESSION_WH) throw refuse(CHARGING_MESSAGES.METER_TOO_HIGH);
  }
}
