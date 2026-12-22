/*
 * Keeps the server's read-only copy of bookings and walk-ins up to date (see modules/mirror/mirrored.ts). A record is
 * cleared only if it has not changed since it was read, so a change made while it was being sent is sent again.
 */
import type { Model } from "mongoose";
import { Booking } from "@/modules/booking/models/booking.model";
import { WalkIn } from "@/modules/walkin/models/walkIn.model";
import { Logger } from "@/shared/utils/logger";
import type { CoreClient, SessionKind } from "../clients/core.client";

const BATCH = 100;

export class MirrorSync {
  private _timer: NodeJS.Timeout | null = null;
  private _running: Promise<number> | null = null;
  private _next: Promise<number> | null = null;

  constructor(private _core: Pick<CoreClient, "sendCopy">) {}

  start(intervalMs: number): void {
    if (this._timer || intervalMs <= 0) return;
    this._timer = setInterval(() => void this.flush(), intervalMs);
    this._timer.unref();
  }

  stop(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  /**
   * Sends what is waiting; it never rejects. Called during a pass, it ends after the next one (which all callers who
   * arrived meanwhile share), because the pass under way may already have read past their change.
   */
  flush(): Promise<number> {
    if (!this._running) return this.begin();
    return (this._next ??= this._running.then(() => {
      this._next = null;
      return this._running ?? this.begin();
    }));
  }

  private begin(): Promise<number> {
    const run: Promise<number> = (async () => (await this.pass("booking", Booking)) + (await this.pass("walk_in", WalkIn)))().finally(() => {
      if (this._running === run) this._running = null;
    });
    return (this._running = run);
  }

  /** The records waiting, oldest change first. One that cannot be sent ends the pass: the server is probably down. */
  private async pass<T>(kind: SessionKind, model: Model<T>): Promise<number> {
    let sent = 0;
    try {
      for (;;) {
        const batch = await model.collection.find({ mirrorPending: true }).sort({ updatedAt: 1 }).limit(BATCH).toArray();
        for (const row of batch) {
          const { mirrorPending: _pending, ...record } = row;
          await this._core.sendCopy(kind, record);
          // Straight to the collection: clearing the mark is not a change to the record.
          await model.collection.updateOne({ _id: row._id, mirrorVersion: row.mirrorVersion }, { $unset: { mirrorPending: "" } });
          sent++;
        }
        if (batch.length < BATCH) return sent;
      }
    } catch (e) {
      Logger.warn("Could not send records to the server; they are sent again later", { kind, reason: (e as Error).name });
      return sent;
    }
  }
}
