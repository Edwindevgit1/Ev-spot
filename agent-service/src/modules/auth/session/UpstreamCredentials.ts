import { accessCookieName, SESSION_ROLE_HEADER } from "../../../shared/constants/session.js";

/**
 * One driver's access token, read from their own request, and the account key it belongs to. It lets this service call
 * the EV Spot server as that driver, so the server's own checks (session, account, role, ownership, blocking, every
 * business rule) apply exactly as they do for the web app.
 *
 * - Only the access cookie is ever relayed. The refresh token never leaves the browser's call to the EV Spot server.
 * - The token is a private field: it is not enumerable, so JSON.stringify, the logger and `console.log` cannot reveal it.
 * - It lives for one request. It is never stored in the database.
 */
export class UpstreamCredentials {
  readonly #accessToken: string;

  constructor(
    /** The account id the web app named in X-Session-Role (or the only session cookie present). */
    readonly sessionKey: string,
    accessToken: string,
  ) {
    this.#accessToken = accessToken;
  }

  /** The headers that authenticate one call to the EV Spot server as this driver, exactly as the web app would. */
  headers(): Record<string, string> {
    return { cookie: `${accessCookieName(this.sessionKey)}=${this.#accessToken}`, [SESSION_ROLE_HEADER]: this.sessionKey };
  }

  toJSON(): Record<string, string> {
    return { sessionKey: this.sessionKey, accessToken: "[redacted]" };
  }
}
