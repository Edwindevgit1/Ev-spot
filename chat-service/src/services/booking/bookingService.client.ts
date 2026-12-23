import { AUTH_MESSAGES } from "@/constants/messages";
import { ERROR_CODES } from "@/constants/errorCodes";
import { BOOKING_ROUTES, SERVICE_KEY_HEADER } from "@/constants/routes";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { ChatSession, IBookingServiceClient } from "@/interfaces/service/booking/IBookingServiceClient";
import type { SessionKind } from "@/models/conversation.model";
import { Logger } from "@/utils/logger";
import { traceHeaders } from "@/utils/traceContext";

const TIMEOUT_MS = 3_000;

/** Asks the booking service, with the internal service key. */
export class BookingServiceClient implements IBookingServiceClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async session(kind: SessionKind, id: string): Promise<ChatSession | null> {
    let res: Response;
    try {
      res = await fetch(this._baseUrl + BOOKING_ROUTES.chatSession(kind, id), { headers: { ...traceHeaders(), [SERVICE_KEY_HEADER]: this._serviceKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    const session = ((await res.json()) as { data?: { session?: ChatSession | null } }).data?.session;
    if (session === undefined) throw this.unavailable("unexpected answer");
    return session;
  }

  private unavailable(reason: string): AppError {
    Logger.warn("The booking service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
