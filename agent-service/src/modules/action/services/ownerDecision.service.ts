import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import { ownerDecisionOf, ownerReasonOf } from "../../evspot/bookingDecision.js";
import type { EvSpotBooking, IEvSpotBookingApi } from "../../evspot/evspot.api.js";
import type { PendingActionRepository } from "../repositories/pendingAction.repository.js";

/** A booking the agent sent is checked for the station's decision until a day after its start: after that a decision is moot. */
export const OWNER_DECISION_WINDOW_MS = 24 * 60 * 60_000;

/**
 * Finds out, as the driver, whether the station rejected or cancelled a booking the agent sent, and keeps the answer on the action.
 * Read-only towards EV Spot (it only lists the driver's bookings), and it records a decision once: the first recording wins, so the
 * driver is told once however many reads or turns see it.
 */
export class OwnerDecisionService {
  constructor(
    private _actions: Pick<PendingActionRepository, "listForConversation" | "recordOwnerDecision">,
    private _evspot: Pick<IEvSpotBookingApi, "listBookings">,
    private _logger: ILogger,
    private _clock: () => number = Date.now,
  ) {}

  /**
   * The booking, as EV Spot now lists it, when the station's decision on the conversation's latest booking was recorded by this call.
   * Null when there is nothing new to say: no booking, still open, the driver's own cancellation, already recorded, or EV Spot could not
   * be read (then nothing is recorded, and the next read tries again).
   */
  async recordNewDecision(driver: DriverSession, conversationId: string, requestId?: string): Promise<EvSpotBooking | null> {
    try {
      const [latest] = await this._actions.listForConversation(driver.userId, conversationId, 1);
      if (latest?.kind !== "booking" || latest.status !== "succeeded" || !latest.result || latest.result.ownerDecision) return null;
      const startsAt = Date.parse(latest.params.startsAt);
      if (!(startsAt > this._clock() - OWNER_DECISION_WINDOW_MS)) return null;

      const bookingId = latest.result.bookingId;
      const found = (await this._evspot.listBookings(driver.credentials, requestId)).find((b) => b.id === bookingId);
      if (!found || !ownerDecisionOf(found)) return null;

      const recorded = await this._actions.recordOwnerDecision(driver.userId, String(latest._id), {
        ownerDecision: ownerDecisionOf(found)!,
        bookingStatus: found.status,
        ...(ownerReasonOf(found) ? { ownerReason: ownerReasonOf(found).slice(0, 300) } : {}),
        refundedPaise: found.refundedPaise,
      });
      return recorded ? found : null;
    } catch (e) {
      this._logger.warn("Checking the station's decision on a booking failed; will try again on the next read", { requestId, err: (e as Error).message });
      return null;
    }
  }
}
