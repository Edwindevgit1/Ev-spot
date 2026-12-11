import { z } from "zod";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { AUTH_MESSAGES } from "../../../shared/constants/messages.js";
import { EVSPOT_ROUTES } from "../../../shared/constants/routes.js";
import { ACCOUNT_KEY, DRIVER_ROLE } from "../../../shared/constants/session.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../../evspot/errors.js";
import type { IEvSpotClient } from "../../evspot/interfaces/IEvSpotClient.js";
import type { IDriverAuthService } from "../interfaces/IDriverAuthService.js";
import { DriverSession } from "../session/DriverSession.js";
import type { UpstreamCredentials } from "../session/UpstreamCredentials.js";

/** The part of GET /auth/me this service reads. Email and phone are not kept. */
const meSchema = z.object({
  user: z.object({
    id: z.string().regex(ACCOUNT_KEY),
    role: z.string(),
    name: z.string().optional(),
  }),
});

/**
 * Authenticates a driver by asking the EV Spot server, on every request, through its own GET /auth/me.
 *
 * The EV Spot server verifies the token's signature and expiry and re-reads the account (so a block or a role change
 * applies at once). This service never sees the JWT secret and never decodes the token itself: there is one place that
 * decides who is signed in, and it is the EV Spot server.
 */
export class DriverAuthService implements IDriverAuthService {
  constructor(
    private _evspot: IEvSpotClient,
    private _logger: ILogger,
  ) {}

  async verify(credentials: UpstreamCredentials, requestId?: string): Promise<DriverSession> {
    let data: unknown;
    try {
      data = await this._evspot.request<unknown>({ path: EVSPOT_ROUTES.AUTH_ME, credentials, ...(requestId ? { requestId } : {}) });
    } catch (e) {
      throw this.toAppError(e);
    }

    const parsed = meSchema.safeParse(data);
    if (!parsed.success) {
      this._logger.error("EV Spot /auth/me answered in an unexpected shape", { requestId });
      throw new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
    const { user } = parsed.data;

    // The cookie is named after its account. A token for one account under another account's name is refused, so a
    // request can only ever act as the account it says it is.
    if (user.id !== credentials.sessionKey) {
      this._logger.warn("Session key does not match the token's account", { requestId });
      throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    }
    if (user.role !== DRIVER_ROLE) throw new AppError(AUTH_MESSAGES.DRIVERS_ONLY, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);

    return new DriverSession(user.id, DRIVER_ROLE, user.name, credentials);
  }

  /** The EV Spot server's answer, in the codes the web app already handles. */
  private toAppError(e: unknown): AppError {
    if (e instanceof EvSpotApiError) {
      if (e.status === StatusCode.FORBIDDEN && e.code === ERROR_CODES.ACCOUNT_BLOCKED) return new AppError(e.message, StatusCode.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED);
      if (e.status === StatusCode.FORBIDDEN) return new AppError(AUTH_MESSAGES.DRIVERS_ONLY, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
      if (e.status === StatusCode.TOO_MANY_REQUESTS) return new AppError(e.message, StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED);
      // 401 (expired or invalid token) and anything else: the web app refreshes the session and tries once more.
      return new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
    }
    if (e instanceof EvSpotUnavailableError) {
      this._logger.warn("EV Spot server unavailable while verifying a session", { reason: e.reason, status: e.status });
      return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
    this._logger.error("Unexpected error while verifying a session", e);
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
