import type { ObjectId } from "bson";
import type { IWalkIn, WalkInStatus } from "../../domain/walk-in";

/** Walk-ins. Every change of state is one conditional update, as for bookings. */
export abstract class WalkInRepository {
  abstract create(data: Partial<IWalkIn>): Promise<IWalkIn>;

  /** The walk-in this driver requested with this idempotency key, if any (whatever its status now). */
  abstract findByRequestKey(userId: string, clientRequestId: string): Promise<IWalkIn | null>;

  /** The driver's most recent walk-ins, newest first. */
  abstract listByUser(userId: string): Promise<IWalkIn[]>;

  abstract findOwnedByUser(userId: string, id: string): Promise<IWalkIn | null>;

  /** Walk-ins holding a charger (accepted or charging) at these stations. Read-only; used for charger availability. */
  abstract occupyingAtStations(stationIds: ObjectId[]): Promise<Pick<IWalkIn, "stationId" | "chargerIndex" | "status">[]>;

  /** The walk-ins holding a charger (accepted or charging), at any station. */
  abstract findOccupying(): Promise<IWalkIn[]>;

  /** The walk-in holding this charger, if any. */
  abstract findOccupyingCharger(stationId: ObjectId, chargerIndex: number): Promise<IWalkIn | null>;

  /** Marks the stop notice as sent. False when it already was, or the walk-in no longer holds a charger. */
  abstract markStopNotice(id: ObjectId | string, now: Date): Promise<boolean>;

  /** Walk-ins at any station that are not charging yet: requested or accepted. */
  abstract findWaiting(): Promise<IWalkIn[]>;

  /** Requests at these stations that are still waiting for a charger. Read-only; used for the line. */
  abstract findRequestedAtStations(stationIds: ObjectId[]): Promise<Pick<IWalkIn, "_id" | "stationId" | "carConnectorType" | "requestedAt">[]>;

  /** Walk-ins at the given stations, newest first. */
  abstract listForStations(stationIds: ObjectId[]): Promise<IWalkIn[]>;

  /** One walk-in, only when it is at one of the given stations. */
  abstract findForStations(id: string, stationIds: ObjectId[]): Promise<IWalkIn | null>;

  abstract findById(id: string): Promise<IWalkIn | null>;

  /** The walk-in charging on this charger now. */
  abstract findChargingOn(stationId: string, chargerIndex: number): Promise<IWalkIn | null>;

  /**
   * Moves a walk-in to a new state only while it is still in one of the expected states. Null when it is not, so two
   * people acting at once cannot both win.
   */
  abstract transition(id: ObjectId | string, from: WalkInStatus[], set: Record<string, unknown>): Promise<IWalkIn | null>;
}
