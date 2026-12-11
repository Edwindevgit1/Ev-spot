import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { CloseRequestResult, EvSpotBooking, IEvSpotBookingApi } from "../../evspot/evspot.api.js";
import { asBooking, type IBookingAction, type IPendingAction } from "../models/pendingAction.model.js";
import type { PendingActionRepository } from "../repositories/pendingAction.repository.js";
import { FAILURE_TEXT } from "./bookingErrors.js";

/**
 * What reconciliation may ask EV Spot. Reads, and settling a key for good when EV Spot can prove nothing was or will be
 * made under it. Deliberately no way to create a booking: a same-key retry is the approval service's to make.
 */
export type ReconcileApi = Pick<IEvSpotBookingApi, "listBookings" | "closeBookingRequest">;

/** The booking request key: the action id. Fixed for the action's life, so every attempt for it is the same request at EV Spot. */
export const requestKeyOf = (a: Pick<IPendingAction, "_id">): string => String(a._id);

export const resultOf = (b: EvSpotBooking) => ({ bookingId: b.id, reference: b.reference, bookingStatus: b.status, bookedAt: new Date(b.bookedAt), bookingFeePaise: b.bookingFeePaise });

type Outcome = Parameters<PendingActionRepository["resolveUnknown"]>[3];

/**
 * The read side of resolving an unknown booking outcome, as the driver. It never decides "not made" on its own evidence (an
 * empty list proves nothing: a request may still be on its way or stalled at EV Spot); only EV Spot's `closed` answer, which
 * also stops any later request with the key, lets an action be recorded as not created. The approval service drives it.
 */
export class ReconcileService {
  constructor(
    private _actions: PendingActionRepository,
    private _evspot: ReconcileApi,
    private _logger: ILogger,
    private _clock: () => number = Date.now,
  ) {}

  /** The booking EV Spot lists under this action's key, if any. */
  async findBooking(driver: DriverSession, action: IBookingAction, requestId?: string): Promise<EvSpotBooking | null> {
    const key = requestKeyOf(action);
    return (await this._evspot.listBookings(driver.credentials, requestId)).find((b) => b.clientRequestId === key) ?? null;
  }

  /** Asks EV Spot to close the key. Only `closed` is proof that no booking exists or can still be made. */
  async closeKey(driver: DriverSession, action: IBookingAction, requestId?: string): Promise<CloseRequestResult> {
    return await this._evspot.closeBookingRequest(driver.credentials, requestKeyOf(action), requestId);
  }

  /** outcome_unknown -> succeeded, with EV Spot's booking. Once, whoever gets there first. */
  async succeeded(driver: DriverSession, action: IBookingAction, booking: EvSpotBooking): Promise<IBookingAction> {
    return await this.resolve(driver, action, "succeeded", { result: resultOf(booking) });
  }

  /**
   * outcome_unknown -> failed_before_create. Call only after EV Spot answered `closed` for the key: then nothing was made and
   * nothing can be made under it any more, so telling the driver it did not go through can never be contradicted later.
   */
  async notCreated(driver: DriverSession, action: IBookingAction, refusal?: { code: string; message: string }): Promise<IBookingAction> {
    return await this.resolve(driver, action, "failed_before_create", {
      failure: { stage: "after_unknown", code: refusal?.code ?? "NOT_CREATED", message: refusal?.message ?? FAILURE_TEXT.NOT_CREATED! },
    });
  }

  private async resolve(driver: DriverSession, action: IBookingAction, to: "succeeded" | "failed_before_create", outcome: Outcome): Promise<IBookingAction> {
    const id = requestKeyOf(action);
    const done = await this._actions.resolveUnknown(driver.userId, id, to, outcome, new Date(this._clock()));
    this._logger.info("Booking outcome reconciled", { actionId: id, status: done?.status ?? "already_resolved" });
    return asBooking(done ?? (await this._actions.findOwned(driver.userId, id)) ?? action);
  }
}
