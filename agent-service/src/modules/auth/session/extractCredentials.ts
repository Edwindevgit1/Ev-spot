import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { AUTH_MESSAGES } from "../../../shared/constants/messages.js";
import { ACCESS_COOKIE, ACCOUNT_KEY, ADMIN_SESSION_KEY, accessCookieName, JWT_SHAPE, MAX_TOKEN_LENGTH } from "../../../shared/constants/session.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import { UpstreamCredentials } from "./UpstreamCredentials.js";

const unauthenticated = () => new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);

/**
 * Picks the session this request is for and reads its access token, following the EV Spot server's own rules
 * (server/src/shared/utils/sessionRole.ts) but stricter, because the token is about to be relayed:
 *
 * - X-Session-Role names the account: it must be an account id. "admin" is refused: the assistant is for drivers, and
 *   the admin session is never relayed.
 * - Without the header, the request must carry exactly one driver/owner access cookie. With several accounts signed in
 *   in one browser, guessing could act as the wrong person, so the request is refused instead.
 * - The token must look like a JWT, so it cannot inject other cookies into the relayed Cookie header.
 *
 * This only reads the credentials. Whether they are valid, and whose they are, is decided by the EV Spot server.
 */
export function extractCredentials(sessionHeader: string | undefined, cookies: Record<string, unknown> | undefined): UpstreamCredentials {
  const jar = cookies ?? {};
  const header = sessionHeader?.trim();

  let key: string;
  if (header) {
    if (header === ADMIN_SESSION_KEY) throw new AppError(AUTH_MESSAGES.DRIVERS_ONLY, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (!ACCOUNT_KEY.test(header)) throw unauthenticated();
    key = header;
  } else {
    const keys = Object.keys(jar)
      .map((name) => ACCESS_COOKIE.exec(name)?.[1])
      .filter((k): k is string => !!k);
    if (keys.length !== 1) throw unauthenticated();
    key = keys[0]!;
  }

  const token = jar[accessCookieName(key)];
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH || !JWT_SHAPE.test(token)) throw unauthenticated();
  return new UpstreamCredentials(key, token);
}
