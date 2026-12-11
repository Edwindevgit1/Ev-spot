import mongoose, { type Document, Schema, type Types } from "mongoose";
import { ACTION_KINDS, ACTION_STATUSES, type ActionKind, type ActionStatus } from "../rules/actionState.js";
import type { BookingParams } from "../rules/bookingParams.js";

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

export interface IPendingAction extends Document {
  /** The verified driver (EV Spot account id). In every query. */
  driverId: Types.ObjectId;
  conversationId: Types.ObjectId;
  kind: ActionKind;
  status: ActionStatus;
  /** true while proposed, approving or outcome_unknown; absent otherwise. One live action per conversation (unique index). */
  live?: true;
  /** Immutable after creation. */
  params: BookingParams;
  /** sha256 of the canonical params. The approval must carry the same value. */
  paramsHash: string;
  display?: IActionDisplay;
  /** Approval deadline. Checked by code at claim time; never removed by TTL while the action is live. */
  expiresAt: Date;
  /** Set by the atomic claim. Only the request holding `requestId` may finish it; after `leaseUntil` it is presumed lost. */
  claim?: { requestId: string; claimedAt: Date; leaseUntil: Date };
  /** The EV Spot booking, by reference only. */
  result?: { bookingId: string; reference?: string; bookingStatus?: string; bookedAt?: Date; bookingFeePaise?: number };
  failure?: { stage: "before_create" | "after_unknown"; code: string; message?: string };
  history: { status: ActionStatus; at: Date; requestId?: string }[];
  /** TTL: kept as long as its conversation, so finished cards still render. */
  retainUntil: Date;
  createdAt: Date;
  updatedAt: Date;
}

const paramsSchema = new Schema<BookingParams>(
  {
    stationId: { type: String, required: true },
    carId: { type: String, required: true },
    chargerIndex: { type: Number, required: true },
    startsAt: { type: String, required: true },
    slotDate: { type: String, required: true },
    socCurrent: { type: Number, required: true },
    socTarget: { type: Number, required: true },
  },
  { _id: false },
);

const displaySchema = new Schema<IActionDisplay>(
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
  },
  { _id: false },
);

/* Collection `agent_pending_actions`, in the agent's own database. */
const pendingActionSchema = new Schema<IPendingAction>(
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
      type: new Schema({ bookingId: { type: String, required: true }, reference: String, bookingStatus: String, bookedAt: Date, bookingFeePaise: Number }, { _id: false }),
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
// One live action per conversation: two proposals, or a proposal and an approval in flight, cannot coexist.
pendingActionSchema.index({ conversationId: 1 }, { unique: true, partialFilterExpression: { live: true } });
pendingActionSchema.index({ driverId: 1, conversationId: 1, createdAt: -1 });
// Retention only. The approval deadline is expiresAt, enforced in code.
pendingActionSchema.index({ retainUntil: 1 }, { expireAfterSeconds: 0 });

export const PendingAction = mongoose.model<IPendingAction>("AgentPendingAction", pendingActionSchema);
