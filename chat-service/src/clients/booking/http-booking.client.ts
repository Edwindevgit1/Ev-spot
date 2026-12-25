import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { ERROR_CODES } from "../../constants/error-codes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { BOOKING_ROUTES, SERVICE_KEY_HEADER } from "../../constants/routes";
import { AppError } from "../../utils/app-error";
import { traceHeaders } from "../../utils/trace-context";
import type { SessionKind } from "../../chat/domain/conversation";
import { BookingClient, type ChatSession } from "./booking.client";

const TIMEOUT_MS = 3_000;

/** Asks the booking service, with the internal service key. */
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

  async session(kind: SessionKind, id: string): Promise<ChatSession | null> {
    let res: Response;
    try {
      res = await fetch(this.baseUrl + BOOKING_ROUTES.chatSession(kind, id), { headers: { ...traceHeaders(), [SERVICE_KEY_HEADER]: this.serviceKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    const session = ((await res.json()) as { data?: { session?: ChatSession | null } }).data?.session;
    if (session === undefined) throw this.unavailable("unexpected answer");
    return session;
  }

  private unavailable(reason: string): AppError {
    this.logger.warn("The booking service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
