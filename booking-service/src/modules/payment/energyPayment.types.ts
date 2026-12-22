import { Schema, type Types } from "mongoose";

/*
 * What a booking or a walk-in records about the driver's payment for the energy and the owner's payout (Phase 7a). Both
 * collections carry the same two optional sub-documents. A session without them (made before this existed) is simply "due"
 * while it is awaiting payment, and has no payout owed.
 */

/** due: waiting for the driver. processing: an attempt holds the claim. paid: the energy is paid and the session is completed. */
export type EnergyPaymentState = "due" | "processing" | "paid" | "written_off";

/** One line of the append-only history of what an owner or an admin did to a session's payment. Never edited or removed. */
export interface IPaymentAudit {
  at: Date;
  action: "energy_corrected" | "written_off";
  actorId: Types.ObjectId;
  actorRole: "owner" | "admin";
  reason: string;
  kwhBefore?: number;
  kwhAfter?: number;
  /** The amount the driver owed for the energy, in paise, before and after. A write-off leaves the amount unpaid, so `paiseAfter` is 0. */
  paiseBefore: number;
  paiseAfter: number;
  /** The payment revision this change produced. */
  revisionAfter?: number;
}

export interface IEnergyPayment {
  /** Missing only on a session that holds audit entries and has not had a payment attempt. Treated as `due`. */
  state?: EnergyPaymentState;
  /** How many times the owner has corrected the energy. Pins the claim: a payment claim made on an older figure is refused. */
  corrections?: number;
  /** Goes up by one, in the same update, whenever the authoritative amount changes (a correction or a write-off). See paymentRevision.ts. */
  revision?: number;
  audit?: IPaymentAudit[];
  /** `energy:<sessionId>`: one payment per session, so the key never needs to come from a client. */
  key?: string;
  /** Who holds the claim. Only the holder can complete the session. */
  claimToken?: string;
  /** Grows with every claim (a first claim is 1, a takeover of a stale one is the next). */
  gen?: number;
  claimedAt?: Date;
  /** The amount the claim is for, in paise, frozen when the claim was made. */
  amountPaise?: number;
  /**
   * Set only while the sweep is failing to recover this claim, and removed when the claim is released or completed: how often
   * it has tried, when it may try again (backoff), since when the claim has been stuck, and why the last try failed.
   */
  recoveryAttempts?: number;
  nextRecoveryAt?: Date;
  recoverySince?: Date;
  lastRecoveryAt?: Date;
  lastError?: string;
}

/** pending: owed to the owner and not yet fully applied. done: applied. */
export interface IEnergyPayout {
  state: "pending" | "done";
  /** What the session earns in total before any commission, in paise. Written in the same update that completes the session. */
  grossPaise: number;
  /** What the owner is credited, decided once (after the commission record, if any, exists) and never decided again. */
  netPaise?: number;
  /** The commission record for this session, when the owner is on the commission plan. */
  commissionRecordId?: Types.ObjectId;
  attempts?: number;
  /** Set in the update that makes the payout `done`; cleared once the wallet markers are settled. While set, the sweep settles them. */
  settleMarkers?: boolean;
  /** When the sweep may try again. Each try pushes it out, so one stuck payout cannot hold up the others. */
  nextAttemptAt?: Date;
  /** The last failed try, when and why. Removed once the payout is done. */
  lastAttemptAt?: Date;
  lastError?: string;
}

/** The two sub-documents' fields for a Mongoose schema. Declared once so both collections stay identical. */
export const energyPaymentSchemaFields = () => ({
  payment: {
    type: new Schema(
      {
        // Not required: a session can hold audit entries before any attempt has made a payment state.
        state: { type: String, enum: ["due", "processing", "paid", "written_off"] },
        corrections: { type: Number, min: 0, max: 3 },
        revision: { type: Number, min: 0 },
        audit: {
          type: [
            new Schema(
              {
                at: { type: Date, required: true },
                action: { type: String, enum: ["energy_corrected", "written_off"], required: true },
                actorId: { type: Schema.Types.ObjectId, required: true },
                actorRole: { type: String, enum: ["owner", "admin"], required: true },
                reason: { type: String, required: true, maxlength: 300 },
                kwhBefore: { type: Number },
                kwhAfter: { type: Number },
                paiseBefore: { type: Number, required: true },
                paiseAfter: { type: Number, required: true },
                revisionAfter: { type: Number, min: 0 },
              },
              { _id: false },
            ),
          ],
          default: undefined,
        },
        key: { type: String, maxlength: 64 },
        claimToken: { type: String, maxlength: 64 },
        gen: { type: Number, min: 0 },
        claimedAt: { type: Date },
        amountPaise: { type: Number, min: 0 },
        recoveryAttempts: { type: Number, min: 0 },
        nextRecoveryAt: { type: Date },
        recoverySince: { type: Date },
        lastRecoveryAt: { type: Date },
        lastError: { type: String, maxlength: 200 },
      },
      { _id: false },
    ),
  },
  payout: {
    type: new Schema(
      {
        state: { type: String, enum: ["pending", "done"], required: true },
        grossPaise: { type: Number, required: true, min: 0 },
        netPaise: { type: Number, min: 0 },
        commissionRecordId: { type: Schema.Types.ObjectId },
        attempts: { type: Number, min: 0 },
        settleMarkers: { type: Boolean },
        nextAttemptAt: { type: Date },
        lastAttemptAt: { type: Date },
        lastError: { type: String, maxlength: 200 },
      },
      { _id: false },
    ),
  },
});

/** The two partial indexes the sweep relies on, for a collection. Additive; declared in each schema. */
export const ENERGY_PAYMENT_INDEXES = [
  { key: { "payment.state": 1, "payment.claimedAt": 1 } as Record<string, 1>, partial: { "payment.state": "processing" } },
  { key: { "payout.nextAttemptAt": 1, _id: 1 } as Record<string, 1>, partial: { "payout.state": "pending" } },
  { key: { "payout.settleMarkers": 1, _id: 1 } as Record<string, 1>, partial: { "payout.settleMarkers": true } },
] as const;
