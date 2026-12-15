import mongoose, { Types, type UpdateQuery } from "mongoose";
import { type IActionDisplay, type IBookingAction, type IPendingAction, type IWalkInAction, MAX_ACTION_HISTORY, PendingAction } from "../models/pendingAction.model.js";
import { parseActionResult, resultKindOf } from "../rules/actionKinds.js";
import { type ActionKind, type ActionStatus, assertTransition, BLOCKING_STATUSES, isLive, sourcesOf } from "../rules/actionState.js";
import type { BookingParams } from "../rules/bookingParams.js";
import { type WalkInDisplay, walkInDisplaySchema } from "../rules/walkInDisplay.js";
import type { WalkInParams } from "../rules/walkInParams.js";

const oid = (id: string): Types.ObjectId | null => (mongoose.isValidObjectId(id) && /^[a-f0-9]{24}$/i.test(id) ? new Types.ObjectId(id) : null);

export type CreateResult<A extends IPendingAction = IPendingAction> = { kind: "created"; action: A } | { kind: "live_exists" };
export type ClaimResult<A extends IPendingAction = IPendingAction> = { kind: "claimed"; action: A } | { kind: "not_claimable"; action: A | null };
type Outcome = Pick<IPendingAction, "result" | "failure">;

/** What a new action needs besides its params. The params are validated (strictly, by kind) when it is stored. */
interface NewActionBase {
  paramsHash: string;
  expiresAt: Date;
  retainUntil: Date;
  requestId?: string;
}
/** `kind` may be left out for a booking: it is what every action was before there was another kind. */
export type NewBookingAction = NewActionBase & { kind?: "booking"; params: BookingParams; display?: IActionDisplay };
export type NewWalkInAction = NewActionBase & { kind: "walk_in"; params: WalkInParams; display?: WalkInDisplay };

/**
 * Pending actions of every kind, always for one verified driver: every method takes the driver id and puts it in the query, so another
 * driver's action looks absent. Every state change is one conditional update whose filter names the allowed source states
 * (from the state machine), so of any number of requests racing for the same change exactly one wins, and a change the
 * machine does not allow is impossible. Changes that finish an approval are fenced by the claim's request id.
 */
export class PendingActionRepository {
  /**
   * Inserts a proposal of either kind. `live_exists` when the conversation already has a live action, of any kind (the unique
   * index decides). Params that are not exactly the canonical, strictly valid params of the kind, or whose hash is not theirs,
   * are refused (a ValidationError) before anything is stored.
   */
  async create(driverId: string, conversationId: string, a: NewBookingAction, now?: Date): Promise<CreateResult<IBookingAction>>;
  async create(driverId: string, conversationId: string, a: NewWalkInAction, now?: Date): Promise<CreateResult<IWalkInAction>>;
  async create(driverId: string, conversationId: string, a: NewBookingAction | NewWalkInAction, now = new Date()): Promise<CreateResult> {
    try {
      // A plain record: the union of the two kinds' typed params does not pass through Mongoose's own typing, and the model's
      // validation hook (strict params and hash by kind) is what guarantees the stored shape.
      const doc: Record<string, unknown> = {
        driverId: new Types.ObjectId(driverId),
        conversationId: new Types.ObjectId(conversationId),
        kind: a.kind ?? "booking",
        status: "proposed",
        live: true,
        params: a.params,
        paramsHash: a.paramsHash,
        // A walk-in's display is checked strictly here, before Mongoose sees it: Mongoose silently drops keys its schema does
        // not know, and an unwanted one (a charger index, a fee) must be refused, not quietly lost.
        ...(a.display ? { display: a.kind === "walk_in" ? walkInDisplaySchema.parse(a.display) : a.display } : {}),
        expiresAt: a.expiresAt,
        retainUntil: a.retainUntil,
        history: [{ status: "proposed", at: now, ...(a.requestId ? { requestId: a.requestId } : {}) }],
      };
      const action = (await PendingAction.create(doc)) as unknown as IPendingAction;
      return { kind: "created", action };
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return { kind: "live_exists" };
      throw e;
    }
  }

  async findOwned(driverId: string, actionId: string): Promise<IPendingAction | null> {
    const _id = oid(actionId);
    if (!_id) return null;
    return await PendingAction.findOne({ _id, driverId: new Types.ObjectId(driverId) });
  }

  /** The conversation's live action, if any. */
  async findLive(driverId: string, conversationId: string): Promise<IPendingAction | null> {
    const c = oid(conversationId);
    if (!c) return null;
    return await PendingAction.findOne({ driverId: new Types.ObjectId(driverId), conversationId: c, live: true });
  }

  /** The conversation's actions, newest first. */
  async listForConversation(driverId: string, conversationId: string, limit: number): Promise<IPendingAction[]> {
    const c = oid(conversationId);
    if (!c) return [];
    return await PendingAction.find({ driverId: new Types.ObjectId(driverId), conversationId: c })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit);
  }

  /**
   * The approval claim, in one atomic update: only a proposal of this driver and conversation, still `proposed`, not past
   * its deadline, and whose params hash is the one the driver approved. It becomes `approving`, held by `requestId` until
   * `leaseUntil`. Any number of simultaneous approvals: exactly one is `claimed`; the rest get the action as it now is.
   * With `kind`, only an action of that kind: each kind's executor passes its own, so one can never claim the other's.
   */
  async claim(driverId: string, conversationId: string, actionId: string, approvedHash: string, requestId: string, now: Date, leaseMs: number, kind: "booking"): Promise<ClaimResult<IBookingAction>>;
  async claim(driverId: string, conversationId: string, actionId: string, approvedHash: string, requestId: string, now: Date, leaseMs: number, kind: "walk_in"): Promise<ClaimResult<IWalkInAction>>;
  async claim(driverId: string, conversationId: string, actionId: string, approvedHash: string, requestId: string, now: Date, leaseMs: number): Promise<ClaimResult>;
  async claim(driverId: string, conversationId: string, actionId: string, approvedHash: string, requestId: string, now: Date, leaseMs: number, kind?: ActionKind): Promise<ClaimResult> {
    const _id = oid(actionId);
    const c = oid(conversationId);
    if (!_id || !c) return { kind: "not_claimable", action: null };
    const ofKind = kind ? { kind } : {};
    const claimed = await this.move(
      { _id, driverId: new Types.ObjectId(driverId), conversationId: c, expiresAt: { $gt: now }, paramsHash: approvedHash, ...ofKind },
      "approving",
      ["proposed"],
      { $set: { claim: { requestId, claimedAt: now, leaseUntil: new Date(now.getTime() + leaseMs) } } },
      now,
      requestId,
    );
    if (claimed) return { kind: "claimed", action: claimed };
    return { kind: "not_claimable", action: await PendingAction.findOne({ _id, driverId: new Types.ObjectId(driverId), conversationId: c, ...ofKind }) };
  }

  /** EV Spot said 401 before anything was sent: the claim is given back (approving -> proposed). Only by its holder. */
  async releaseClaim(driverId: string, actionId: string, requestId: string, now = new Date()): Promise<IPendingAction | null> {
    const _id = oid(actionId);
    if (!_id) return null;
    return await this.move({ _id, driverId: new Types.ObjectId(driverId), "claim.requestId": requestId }, "proposed", ["approving"], { $unset: { claim: 1 } }, now, requestId);
  }

  /**
   * Finishes an approval: approving -> succeeded | stale | failed_before_create | outcome_unknown. Only the request that
   * holds the claim can, so a request that was slow past its lease (and was recovered as outcome_unknown) cannot overwrite it.
   */
  async finish(
    driverId: string,
    actionId: string,
    requestId: string,
    to: "succeeded" | "stale" | "failed_before_create" | "outcome_unknown",
    outcome: Outcome = {},
    now = new Date(),
  ): Promise<IPendingAction | null> {
    const _id = oid(actionId);
    if (!_id) return null;
    return await this.move(
      { _id, driverId: new Types.ObjectId(driverId), "claim.requestId": requestId, ...resultKindFilter(outcome) },
      to,
      ["approving"],
      { $set: outcomeSet(outcome) },
      now,
      requestId,
    );
  }

  /** Reconciliation of an unknown outcome against EV Spot: outcome_unknown -> succeeded | failed_before_create. Once. */
  async resolveUnknown(driverId: string, actionId: string, to: "succeeded" | "failed_before_create", outcome: Outcome = {}, now = new Date()): Promise<IPendingAction | null> {
    const _id = oid(actionId);
    if (!_id) return null;
    return await this.move({ _id, driverId: new Types.ObjectId(driverId), ...resultKindFilter(outcome) }, to, ["outcome_unknown"], { $set: outcomeSet(outcome) }, now);
  }

  /**
   * Records the station's decision on a booking the agent made, once. The action stays `succeeded`; only a booking whose decision is
   * not yet recorded is changed. Returns the action when this call recorded it, and null when it was already recorded or not found.
   */
  async recordOwnerDecision(
    driverId: string,
    actionId: string,
    decision: { ownerDecision: "station_rejected" | "station_cancelled"; bookingStatus: string; ownerReason?: string; refundedPaise: number },
  ): Promise<IPendingAction | null> {
    const _id = oid(actionId);
    if (!_id) return null;
    const set: Record<string, unknown> = {
      "result.ownerDecision": decision.ownerDecision,
      "result.bookingStatus": decision.bookingStatus,
      "result.refundedPaise": decision.refundedPaise,
      ...(decision.ownerReason ? { "result.ownerReason": decision.ownerReason } : {}),
    };
    return await PendingAction.findOneAndUpdate(
      { _id, driverId: new Types.ObjectId(driverId), kind: "booking", status: "succeeded", "result.ownerDecision": { $exists: false } },
      { $set: set },
      { returnDocument: "after" },
    );
  }

  /** The driver rejects the proposal: proposed -> rejected. Repeating it returns the rejected action unchanged. With `kind`, only an action of that kind. */
  async reject(driverId: string, conversationId: string, actionId: string, now: Date | undefined, kind: "booking"): Promise<IBookingAction | null>;
  async reject(driverId: string, conversationId: string, actionId: string, now: Date | undefined, kind: "walk_in"): Promise<IWalkInAction | null>;
  async reject(driverId: string, conversationId: string, actionId: string, now?: Date): Promise<IPendingAction | null>;
  async reject(driverId: string, conversationId: string, actionId: string, now = new Date(), kind?: ActionKind): Promise<IPendingAction | null> {
    const _id = oid(actionId);
    const c = oid(conversationId);
    if (!_id || !c) return null;
    const filter = { _id, driverId: new Types.ObjectId(driverId), conversationId: c, ...(kind ? { kind } : {}) };
    return (await this.move(filter, "rejected", ["proposed"], {}, now)) ?? (await PendingAction.findOne({ ...filter, status: "rejected" }));
  }

  /** Lazy expiry: proposals of this conversation past their deadline become `expired`. Returns how many. */
  async expireDue(driverId: string, conversationId: string, now = new Date()): Promise<number> {
    const c = oid(conversationId);
    if (!c) return 0;
    return await this.moveMany({ driverId: new Types.ObjectId(driverId), conversationId: c, expiresAt: { $lte: now } }, "expired", ["proposed"], now);
  }

  /**
   * A claim whose lease has ended belongs to a request that died or hung: the booking may or may not have been sent, so the
   * action becomes `outcome_unknown` (and is reconciled, never retried). Returns how many.
   */
  async recoverLostClaims(driverId: string, conversationId: string, now = new Date()): Promise<number> {
    const c = oid(conversationId);
    if (!c) return 0;
    return await this.moveMany({ driverId: new Types.ObjectId(driverId), conversationId: c, "claim.leaseUntil": { $lte: now } }, "outcome_unknown", ["approving"], now);
  }

  /** A new proposal replaces the conversation's current one: proposed -> superseded. Never touches one being approved. */
  async supersedeProposed(driverId: string, conversationId: string, now = new Date()): Promise<number> {
    const c = oid(conversationId);
    if (!c) return 0;
    return await this.moveMany({ driverId: new Types.ObjectId(driverId), conversationId: c }, "superseded", ["proposed"], now);
  }

  /**
   * Before the conversation is deleted: its proposals are cancelled, then it is checked for an action that is being approved
   * or whose outcome is unknown. In that order, so an approval that slips in first is seen (blocked), and one that comes
   * after finds nothing left to claim. `blocked: true` means the conversation must not be deleted now.
   */
  async cancelForConversation(driverId: string, conversationId: string, now = new Date()): Promise<{ cancelled: number; blocked: boolean }> {
    const c = oid(conversationId);
    if (!c) return { cancelled: 0, blocked: false };
    const driver = new Types.ObjectId(driverId);
    const cancelled = await this.moveMany({ driverId: driver, conversationId: c }, "cancelled", ["proposed"], now);
    const blocked = !!(await PendingAction.exists({ driverId: driver, conversationId: c, status: { $in: BLOCKING_STATUSES } }));
    return { cancelled, blocked };
  }

  /** Moves the retention of the conversation's actions forward with the conversation's own (every turn does). */
  async extendRetention(driverId: string, conversationId: string, retainUntil: Date): Promise<void> {
    const c = oid(conversationId);
    if (!c) return;
    await PendingAction.updateMany({ driverId: new Types.ObjectId(driverId), conversationId: c, retainUntil: { $lt: retainUntil } }, { $set: { retainUntil } });
  }

  /**
   * Removes the conversation's actions when the conversation is deleted. Never one that is being approved or whose outcome
   * is unknown: whatever happens, the record of a booking that may exist is kept (until its own retention ends).
   */
  async deleteForConversation(driverId: string, conversationId: string): Promise<number> {
    const c = oid(conversationId);
    if (!c) return 0;
    return (await PendingAction.deleteMany({ driverId: new Types.ObjectId(driverId), conversationId: c, status: { $nin: BLOCKING_STATUSES } })).deletedCount;
  }

  /** One conditional move. `from` must all be legal sources of `to`; the filter is narrowed to them. */
  private async move(filter: Record<string, unknown>, to: ActionStatus, from: ActionStatus[], extra: UpdateQuery<IPendingAction>, now: Date, requestId?: string): Promise<IPendingAction | null> {
    return await PendingAction.findOneAndUpdate({ ...filter, status: { $in: legalSources(from, to) } }, update(to, extra, now, requestId), { returnDocument: "after" });
  }

  private async moveMany(filter: Record<string, unknown>, to: ActionStatus, from: ActionStatus[], now: Date): Promise<number> {
    return (await PendingAction.updateMany({ ...filter, status: { $in: legalSources(from, to) } }, update(to, {}, now))).modifiedCount;
  }
}

function legalSources(from: ActionStatus[], to: ActionStatus): ActionStatus[] {
  for (const f of from) assertTransition(f, to);
  return from.filter((f) => sourcesOf(to).includes(f));
}

function update(to: ActionStatus, extra: UpdateQuery<IPendingAction>, now: Date, requestId?: string): UpdateQuery<IPendingAction> {
  const $set = { ...(extra.$set ?? {}), status: to, ...(isLive(to) ? { live: true } : {}) };
  const $unset = { ...(extra.$unset ?? {}), ...(isLive(to) ? {} : { live: 1 }) };
  return {
    $set,
    ...(Object.keys($unset).length ? { $unset } : {}),
    $push: { history: { $each: [{ status: to, at: now, ...(requestId ? { requestId } : {}) }], $slice: -MAX_ACTION_HISTORY } },
  };
}

function outcomeSet(o: Outcome): Record<string, unknown> {
  return { ...(o.result ? { result: o.result } : {}), ...(o.failure ? { failure: o.failure } : {}) };
}

/**
 * A result belongs to the kind it carries an id for: it is checked strictly for that kind, and the update only applies to an
 * action of that kind, so a booking result can never be written to a walk-in action, or the other way round. An outcome
 * with no result (a failure) fits any kind.
 */
function resultKindFilter(o: Outcome): { kind?: ActionKind } {
  if (!o.result) return {};
  const kind = resultKindOf(o.result);
  parseActionResult(kind, o.result);
  return { kind };
}
