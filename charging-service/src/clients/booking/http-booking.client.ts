import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { ERROR_CODES } from "../../constants/error-codes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { BOOKING_ROUTES, SERVICE_KEY_HEADER } from "../../constants/routes";
import { AppError } from "../../utils/app-error";
import { BookingClient, type ChargerSession, type EnergyAnswer } from "./booking.client";
import type { SessionKind } from "../../charging/domain/charging-record";
import { traceHeaders } from "../../utils/trace-context";

const LOOKUP_TIMEOUT_MS = 3_000;
/** Finishing a session also prices it and, when nothing is owed, moves money, so it is given longer. */
const REPORT_TIMEOUT_MS = 10_000;

/** Calls the booking service with the internal service key. */
@Injectable()
export class HttpBookingClient extends BookingClient {
  private readonly logger = new Logger(HttpBookingClient.name);
  private readonly baseUrl: string;
  private readonly serviceKey: string;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    this.baseUrl = configService.getOrThrow("clients.bookingServiceUrl", { infer: true });
    this.serviceKey = configService.getOrThrow("clients.internalServiceKey", { infer: true });
  }

  async sessionOnCharger(stationId: string, chargerIndex: number): Promise<ChargerSession | null> {
    const data = await this.call<{ session?: ChargerSession | null }>(BOOKING_ROUTES.SESSION(stationId, chargerIndex), { method: "GET" }, LOOKUP_TIMEOUT_MS);
    if (data.session === undefined) throw this.unavailable("unexpected answer");
    return data.session;
  }

  async reportEnergy(kind: SessionKind, sessionId: string, consumedKwh: number): Promise<EnergyAnswer> {
    const init = { method: "POST", body: JSON.stringify({ kind, id: sessionId, consumedKwh }) };
    const data = await this.call<EnergyAnswer>(BOOKING_ROUTES.ENERGY, init, REPORT_TIMEOUT_MS);
    if (!["recorded", "already_finished", "refused"].includes(data.outcome)) throw this.unavailable("unexpected answer");
    return data;
  }

  private async call<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
    let res: Response;
    try {
      const headers = { ...traceHeaders(), [SERVICE_KEY_HEADER]: this.serviceKey, ...(init.body ? { "content-type": "application/json" } : {}) };
      res = await fetch(this.baseUrl + path, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    return ((await res.json().catch(() => ({}))) as { data?: T }).data ?? ({} as T);
  }

  private unavailable(reason: string): AppError {
    this.logger.warn("The booking service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
