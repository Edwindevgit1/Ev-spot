import { createHash, timingSafeEqual } from "node:crypto";
import { ERROR_CODES } from "../constants/errorCodes";
import { AUTH_MESSAGES } from "../constants/messages";
import { SERVICE_KEY_HEADER } from "../constants/routes";
import { StatusCode } from "../constants/statusCode";
import { AppError } from "../errors/AppError";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Calls between EV Spot services (the booking service and the server). The browser never holds this key. */
export class InternalServiceMiddleware {
  private readonly _expected: Buffer;

  constructor(serviceKey: string) {
    this._expected = digest(serviceKey);
  }

  verify(req: IHttpRequest): void {
    // Compared as hashes in constant time, so neither the key nor its length can be guessed from the timing.
    if (!timingSafeEqual(digest(req.headers.get(SERVICE_KEY_HEADER) ?? ""), this._expected)) {
      throw new AppError(AUTH_MESSAGES.SERVICE_KEY_INVALID, StatusCode.UNAUTHORIZED, ERROR_CODES.SERVICE_KEY_INVALID);
    }
  }
}
