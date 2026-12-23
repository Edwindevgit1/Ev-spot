import { ERROR_CODES } from "../../constants/errorCodes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { SERVER_ROUTES, SERVICE_KEY_HEADER } from "../../constants/routes";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import { Logger } from "../../utils/logger";

const TIMEOUT_MS = 5_000;

export class ServerClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  /** How many plan and payment records the server still holds from before this service existed. Throws when it cannot say. */
  async legacyPaymentCount(): Promise<number> {
    let answer: { ok?: boolean; result?: unknown };
    try {
      const res = await fetch(this._baseUrl + SERVER_ROUTES.LEGACY_PAYMENTS, {
        method: "POST",
        headers: { "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: JSON.stringify({ count: 0, args: {} }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      answer = (await res.json()) as typeof answer;
      if (!answer.ok || !Number.isInteger(Number(answer.result))) throw new Error("unexpected answer");
    } catch (e) {
      Logger.warn("Could not ask the server about older plans", { reason: (e as Error).message });
      throw new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
    return Number(answer.result);
  }
}
