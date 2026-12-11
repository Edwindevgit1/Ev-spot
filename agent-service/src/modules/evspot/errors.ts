/** The EV Spot server answered with a client error (4xx). Its message and code are safe to act on. */
export class EvSpotApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = "EvSpotApiError";
  }
}

export type UnavailableReason = "timeout" | "network" | "server_error" | "bad_response";

/** The EV Spot server could not be reached, took too long, failed (5xx), or sent something that is not its API shape. */
export class EvSpotUnavailableError extends Error {
  constructor(
    readonly reason: UnavailableReason,
    readonly status?: number,
  ) {
    super(`EV Spot server unavailable (${reason}${status ? ` ${status}` : ""})`);
    this.name = "EvSpotUnavailableError";
  }
}
