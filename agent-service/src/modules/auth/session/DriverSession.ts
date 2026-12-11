import type { UpstreamCredentials } from "./UpstreamCredentials.js";

/**
 * The driver a request is for, as the EV Spot server confirmed it (GET /auth/me) during this request.
 * `userId` and `role` come only from that answer: never from the request body, a query, or the language model.
 */
export class DriverSession {
  constructor(
    readonly userId: string,
    readonly role: "user",
    readonly name: string | undefined,
    /** Calls the EV Spot server as this driver. Never serialised. */
    readonly credentials: UpstreamCredentials,
  ) {}

  toJSON(): Record<string, unknown> {
    return { userId: this.userId, role: this.role };
  }
}
