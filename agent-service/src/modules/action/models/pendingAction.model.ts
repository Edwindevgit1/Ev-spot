import mongoose, { type Document, type Model, Schema, type Types } from "mongoose";
import { type BookingResult, paramsAreCanonicalAndHashed, parseActionResult, type WalkInResult } from "../rules/actionKinds.js";
import { ACTION_KINDS, ACTION_STATUSES, type ActionKind, type ActionStatus } from "../rules/actionState.js";
import type { BookingParams } from "../rules/bookingParams.js";
import { type WalkInDisplay, walkInDisplaySchema } from "../rules/walkInDisplay.js";
import type { WalkInParams } from "../rules/walkInParams.js";

/** History entries kept per action. Enough for every legal path through the state machine, with room to spare. */
export const MAX_ACTION_HISTORY = 20;

/** What the driver was shown and approved: a display snapshot, not a booking record. Filled when the proposal is made (Phase 5c). */
export interface IActionDisplay {
  stationName?: string;
  chargerId?: string;
  connectorType?: string;
  powerKw?: number;
  endsAt?: Date;
  energyKwh?: number;
  tariffPaisePerKwh?: number;
  estimatedCostPaise?: number;
  bookingFeePaise?: number;
  walletBalancePaise?: number;
  checkedAt?: Date;
}

/** What every kind of action has: ownership, the one state machine's fields, the claim, the deadline and the history. */
interface IPendingActionBase extends Document {
  /** The verified driver (EV Spot account id). In every query. */
  driverId: Types.ObjectId;
  conversationId: Types.ObjectId;
  status: ActionStatus;
  /** true while proposed, approving or outcome_unknown; absent otherwise. One live action per conversation (unique index). */
  live?: true;
  /** sha256 of the canonical params (by kind). The approval must carry the same value. */
  paramsHash: string;
  /** Approval deadline. Checked by code at claim time; never removed by TTL while the action is live. */
  expiresAt: Date;
  /** Set by the atomic claim. Only the request holding `requestId` may finish it; after `leaseUntil` it is presumed lost. */
  claim?: { requestId: string; claimedAt: Date; leaseUntil: Date };
  failure?: { stage: "before_create" | "after_unknown"; code: string; message?: string };
  history: { status: ActionStatus; at: Date; requestId?: string }[];
  /** TTL: kept as long as its conversation, so finished cards still render. */
  retainUntil: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** A booking request: params are the slot, charger and battery levels; the result is the EV Spot booking, by reference. */
export interface IBookingAction extends IPendingActionBase {
  kind: "booking";
  /** Immutable after creation. */
  params: BookingParams;
  display?: IActionDisplay;
  result?: BookingResult;
}

/** A walk-in request: params are the station and the car only; the result is the EV Spot walk-in, by reference. */
export interface IWalkInAction extends IPendingActionBase {
  kind: "walk_in";
  /** Immutable after creation. */
  params: WalkInParams;
  /** What EV Spot's reads said about the station and car when it was proposed: no fee, charger, slot or wallet (rules/walkInDisplay.ts). */
  display?: WalkInDisplay;
  result?: WalkInResult;
}

/** Any action. `kind` says which params and result it has. */
export type IPendingAction = IBookingAction | IWalkInAction;
export const isBookingAction = (a: IPendingAction): a is IBookingAction => a.kind === "booking";
export const isWalkInAction = (a: IPendingAction): a is IWalkInAction => a.kind === "walk_in";
/**
 * The action as a booking action. The booking services' repository calls are all scoped to kind "booking", so they only ever
 * get one; a walk-in action reaching them would be a bug, never a driver's mistake, so this throws instead of guessing.
 */
export function asWalkIn(a: IPendingAction): IWalkInAction {
  if (a.kind !== "walk_in") throw new Error(`Expected a walk-in action, got ${a.kind}.`);
  return a;
}
export function asBooking(a: IPendingAction): IBookingAction {
  if (a.kind !== "booking") throw new Error(`Expected a booking action, got ${a.kind}.`);
  return a;
}

/*
 * One params schema for both kinds, additive to what booking actions already stored: the fields only a booking has are not
 * required here, and which fields a kind must (and may) have is checked by the validation hook below, with the same strict
 * schemas the proposal and approval code use. Existing booking documents are unchanged.
 */
const paramsSchema = new Schema<BookingParams | WalkInParams>(
  {
    stationId: { type: String, required: true },
    carId: { type: String, required: true },
    chargerIndex: { type: Number },
    startsAt: { type: String },
    slotDate: { type: String },
    socCurrent: { type: Number },
    socTarget: { type: Number },
  },
  { _id: false },
);

/*
 * One display subdocument for both kinds, additive: the walk-in's own fields are after the booking's. The model's validation
 * hook checks a walk-in's display strictly (rules/walkInDisplay.ts); a booking's is stored as before.
 */
const displaySchema = new Schema(
  {
    stationName: { type: String, maxlength: 120 },
    chargerId: { type: String, maxlength: 40 },
    connectorType: { type: String, maxlength: 20 },
    powerKw: Number,
    endsAt: Date,
    energyKwh: Number,
    tariffPaisePerKwh: Number,
    estimatedCostPaise: Number,
    bookingFeePaise: Number,
    walletBalancePaise: Number,
    checkedAt: Date,
    // Walk-in only:
    stationCode: { type: String, maxlength: 20 },
    carLabel: { type: String, maxlength: 120 },
    carConnectorType: { type: String, maxlength: 20 },
    ownerReportedStatus: { type: String, enum: ["available", "busy", "offline"] },
    chargers: { total: Number, recordedFree: Number, compatible: Number, recordedFreeCompatible: Number },
    compatibleChargers: {
      type: [
        new Schema(
          { connectorType: { type: String, maxlength: 20 }, powerKw: Number, current: { type: String, enum: ["AC", "DC"] }, recordedOccupancy: { type: String, enum: ["free", "in_use", "reserved"] } },
          { _id: false },
        ),
      ],
      default: undefined,
    },
  },
  { _id: false },
);

/* Collection `agent_pending_actions`, in the agent's own database. */
const pendingActionSchema = new Schema<
  IPendingActionBase & { kind: ActionKind; params: BookingParams | WalkInParams; display?: IActionDisplay | WalkInDisplay; result?: BookingResult | WalkInResult }
>(
  {
    driverId: { type: Schema.Types.ObjectId, required: true },
    conversationId: { type: Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: ACTION_KINDS, required: true },
    status: { type: String, enum: ACTION_STATUSES, required: true },
    live: { type: Boolean },
    params: { type: paramsSchema, required: true },
    paramsHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    display: { type: displaySchema },
    expiresAt: { type: Date, required: true },
    claim: { type: new Schema({ requestId: { type: String, required: true }, claimedAt: { type: Date, required: true }, leaseUntil: { type: Date, required: true } }, { _id: false }) },
    result: {
      type: new Schema(
        {
          bookingId: String,
          reference: String,
          bookingStatus: String,
          bookedAt: Date,
          bookingFeePaise: Number,
          ownerDecision: { type: String, enum: ["station_rejected", "station_cancelled"] },
          ownerReason: { type: String, maxlength: 300 },
          refundedPaise: Number,
          walkInId: String,
          walkInStatus: String,
          requestedAt: Date,
        },
        { _id: false },
      ),
    },
    failure: {
      type: new Schema(
        { stage: { type: String, enum: ["before_create", "after_unknown"], required: true }, code: { type: String, required: true, maxlength: 64 }, message: { type: String, maxlength: 300 } },
        { _id: false },
      ),
    },
    history: {
      type: [new Schema({ status: { type: String, enum: ACTION_STATUSES, required: true }, at: { type: Date, required: true }, requestId: String }, { _id: false })],
      default: [],
    },
    retainUntil: { type: Date, required: true },
  },
  { timestamps: true, collection: "agent_pending_actions" },
);
/**
 * Whatever way an action is created or saved, its params must be exactly the canonical params of its kind (strict: a walk-in
 * with a slot, or a booking without one, is refused), the hash must be the hash of those params, and a result must be the
 * result of its kind. An action that breaks this is never stored.
 */
pendingActionSchema.pre("validate", function () {
  const plain = (v: unknown) => (v && typeof (v as { toObject?: unknown }).toObject === "function" ? (v as { toObject: () => unknown }).toObject() : v);
  if (!paramsAreCanonicalAndHashed(this.kind, plain(this.params), this.paramsHash)) {
    this.invalidate("params", `The params of a ${this.kind} action must be exactly its canonical params, with the matching hash.`);
  }
  if (this.kind === "walk_in" && this.display && !walkInDisplaySchema.safeParse(plain(this.display)).success) {
    this.invalidate("display", "The display of a walk_in action must be exactly what a walk-in review shows (no fee, charger, slot or wallet).");
  }
  if (this.result) {
    try {
      parseActionResult(this.kind, plain(this.result));
    } catch {
      this.invalidate("result", `The result of a ${this.kind} action must be a ${this.kind} result.`);
    }
  }
});

// One live action per conversation, whatever its kind: two proposals, or a proposal and an approval in flight, cannot coexist.
pendingActionSchema.index({ conversationId: 1 }, { unique: true, partialFilterExpression: { live: true } });
pendingActionSchema.index({ driverId: 1, conversationId: 1, createdAt: -1 });
// Retention only. The approval deadline is expiresAt, enforced in code.
pendingActionSchema.index({ retainUntil: 1 }, { expireAfterSeconds: 0 });

export const PendingAction = mongoose.model("AgentPendingAction", pendingActionSchema) as unknown as Model<IPendingAction>;
