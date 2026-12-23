import { ERROR_CODES } from "@/constants/errorCodes";
import { AUTH_MESSAGES } from "@/constants/messages";
import { BOOKING_ROUTES, SERVICE_KEY_HEADER } from "@/constants/routes";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IBookingClient, IChargerSession, IEnergyAnswer } from "@/interfaces/service/clients/IBookingClient";
import type { SessionKind } from "@/models/chargingRecord.model";
import { Logger } from "@/utils/logger";
import { traceHeaders } from "@/utils/traceContext";

const LOOKUP_TIMEOUT_MS = 3_000;
/** Finishing a session also prices it and, when nothing is owed, moves money, so it is given longer. */
const REPORT_TIMEOUT_MS = 10_000;

/** Calls the booking service with the internal service key. */
export class BookingClient implements IBookingClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async sessionOnCharger(stationId: string, chargerIndex: number): Promise<IChargerSession | null> {
    const data = await this.call<{ session?: IChargerSession | null }>(BOOKING_ROUTES.SESSION(stationId, chargerIndex), { method: "GET" }, LOOKUP_TIMEOUT_MS);
    if (data.session === undefined) throw this.unavailable("unexpected answer");
    return data.session;
  }

  async reportEnergy(kind: SessionKind, sessionId: string, consumedKwh: number): Promise<IEnergyAnswer> {
    const init = { method: "POST", body: JSON.stringify({ kind, id: sessionId, consumedKwh }) };
    const data = await this.call<IEnergyAnswer>(BOOKING_ROUTES.ENERGY, init, REPORT_TIMEOUT_MS);
    if (!["recorded", "already_finished", "refused"].includes(data.outcome)) throw this.unavailable("unexpected answer");
    return data;
  }

  private async call<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
    let res: Response;
    try {
      const headers = { ...traceHeaders(), [SERVICE_KEY_HEADER]: this._serviceKey, ...(init.body ? { "content-type": "application/json" } : {}) };
      res = await fetch(this._baseUrl + path, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    return ((await res.json().catch(() => ({}))) as { data?: T }).data ?? ({} as T);
  }

  private unavailable(reason: string): AppError {
    Logger.warn("The booking service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
