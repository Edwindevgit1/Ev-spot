import type { ServerResponse } from "node:http";

/**
 * The live streams (Server-Sent Events) open right now. One lasts minutes, so a gateway that is stopping ends them instead
 * of waiting: the browser's EventSource opens a new one by itself.
 */
export class LiveStreams {
  readonly #open = new Map<ServerResponse, () => void>();

  /** `end` finishes the answer properly, so the client sees a stream that is over and not a broken one. */
  add(res: ServerResponse, end: () => void): void {
    this.#open.set(res, end);
    res.once("close", () => this.#open.delete(res));
  }

  get size(): number {
    return this.#open.size;
  }

  endAll(): void {
    for (const end of this.#open.values()) end();
  }
}
