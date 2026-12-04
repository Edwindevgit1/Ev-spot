import { AUTH_MESSAGES } from "../../../../shared/constants/messages.js";
import { ERROR_CODES } from "../../../../shared/constants/errorCodes.js";
import { StatusCode } from "../../../../shared/constants/statusCode.js";
import { AppError } from "../../../../shared/errors/AppError.js";
import type { IGoogleProfile, IGoogleVerifier } from "../../interfaces/service/auth/IGoogleVerifier.js";

const TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const TIMEOUT_MS = 8_000;

/** Checks Google access tokens from the sign-in button. Uses Google's own endpoints, so no secret is needed. */
export class GoogleVerifier implements IGoogleVerifier {
  /** @param _clientId GOOGLE_CLIENT_ID. Tokens issued to any other app are refused. */
  constructor(private _clientId: string | undefined) {}

  async verifyAccessToken(accessToken: string): Promise<IGoogleProfile> {
    if (!this._clientId) {
      throw new AppError(AUTH_MESSAGES.GOOGLE_NOT_CONFIGURED, StatusCode.INTERNAL_SERVER_ERROR, ERROR_CODES.GOOGLE_NOT_CONFIGURED);
    }

    // 1. The token must have been issued to this app. Without this, a token made for another app could sign in here.
    const info = await this.getJson(`${TOKENINFO_URL}?access_token=${encodeURIComponent(accessToken)}`);
    if (!info || info.aud !== this._clientId) throw this.failed();

    // 2. The account the token belongs to.
    const profile = await this.getJson(USERINFO_URL, { Authorization: `Bearer ${accessToken}` });
    if (!profile || typeof profile.sub !== "string" || typeof profile.email !== "string") throw this.failed();
    if (profile.email_verified !== true) {
      throw new AppError(AUTH_MESSAGES.GOOGLE_EMAIL_NOT_VERIFIED, StatusCode.BAD_REQUEST, ERROR_CODES.GOOGLE_AUTH_FAILED);
    }

    const email = profile.email.trim().toLowerCase();
    const name = typeof profile.name === "string" && profile.name.trim() ? profile.name.trim().slice(0, 80) : email.split("@")[0]!;
    return { googleId: profile.sub, email, name };
  }

  /** Returns the JSON body, or null when Google refuses the token. Network problems throw. */
  private async getJson(url: string, headers: Record<string, string> = {}): Promise<Record<string, unknown> | null> {
    let response: Response;
    try {
      response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new AppError(AUTH_MESSAGES.GOOGLE_AUTH_FAILED, StatusCode.INTERNAL_SERVER_ERROR, ERROR_CODES.GOOGLE_AUTH_FAILED);
    }
    if (!response.ok) return null;
    return (await response.json()) as Record<string, unknown>;
  }

  private failed(): AppError {
    return new AppError(AUTH_MESSAGES.GOOGLE_AUTH_FAILED, StatusCode.UNAUTHORIZED, ERROR_CODES.GOOGLE_AUTH_FAILED);
  }
}
