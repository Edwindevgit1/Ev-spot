import { SERVER_ROUTES, SERVICE_KEY_HEADER } from "@/constants/routes";
import type { IServerClient } from "@/interfaces/service/server/IServerClient";
import { Logger } from "@/utils/logger";

const TIMEOUT_MS = 3_000;

/** Calls the EV Spot server directly. An event on the message broker takes its place when there is one. */
export class ServerClient implements IServerClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async accountCreated(userId: string): Promise<void> {
    try {
      const res = await fetch(this._baseUrl + SERVER_ROUTES.ACCOUNT_CREATED, {
        method: "POST",
        headers: { "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: JSON.stringify({ userId }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) Logger.warn("The server did not accept a new account's welcome", { userId, status: res.status });
    } catch (e) {
      Logger.warn("Could not tell the server about a new account, so it gets no welcome message", { userId, reason: (e as Error).name });
    }
  }
}
