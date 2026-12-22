import { createHash, timingSafeEqual } from "node:crypto";
import { ERROR_CODES } from "@/shared/constants/errorCodes";
import { AUTH_MESSAGES } from "@/shared/constants/messages";
import { SERVICE_KEY_HEADER } from "@/shared/constants/routes";
import { StatusCode } from "@/shared/constants/statusCode";
import { AppError } from "@/shared/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Guards /internal/*: only a caller with the shared key (the charging service) gets in. */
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
