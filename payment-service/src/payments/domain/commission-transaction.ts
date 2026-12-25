import type { Types } from "mongoose";
import type { PaymentMode } from "./payment-mode";

export const SESSION_KINDS = ["booking", "walk_in"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

export const COMMISSION_STATUSES = ["accrued", "partially_refunded", "reversed"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

export const COMMISSION_SETTLEMENTS = ["retained", "pending_owner_credit"] as const;
export type CommissionSettlement = (typeof COMMISSION_SETTLEMENTS)[number];

export interface CommissionAdjustment {
  refundedPaise: number;
  commissionReversedPaise: number;
  at: Date;
}

/**
 * The platform's cut of one paid charging transaction.
 * `bookingId` is unique, so a session can be charged commission only once however many times it is processed. It holds the id
 * of the session the commission is for: a booking's id, or (since walk-ins pay commission too) a walk-in's. The two kinds of
 * id never collide (they are ObjectIds), and `sessionKind` says which one it is. Records made before it existed have none: they are bookings.
 */
export interface CommissionTransaction {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  bookingId: Types.ObjectId;
  /** Which kind of session `bookingId` is. Absent on older records, which are bookings. */
  sessionKind?: SessionKind;
  stationId: Types.ObjectId;
  driverId: Types.ObjectId;
  /** What the driver paid for the charging transaction. */
  grossPaise: number;
  /** The percentage from the owner's agreed snapshot. */
  commissionPercent: number;
  /** The commission originally calculated on the gross amount. */
  originalCommissionPaise: number;
  /** The commission still due after refunds. */
  commissionPaise: number;
  /** What the owner keeps, after refunds. */
  ownerNetPaise: number;
  /** Total refunded to the driver after the payment. */
  refundedPaise: number;
  status: CommissionStatus;
  /**
   * How the owner's share reached them. Money moves through the platform wallet ledger: the owner's wallet is credited
   * with the net amount only, so the commission is retained by the platform at the moment of payment.
   */
  settlement: CommissionSettlement;
  ownerWalletTransactionId?: string;
  /** "simulated" while payments are pretend. Absent: unclassified. Never taken to be real money. */
  mode?: PaymentMode;
  adjustments: CommissionAdjustment[];
  createdAt: Date;
  updatedAt: Date;
}

/** The commission on an amount, in whole paise, rounded half up. Never more than the amount. */
export const commissionFor = (grossPaise: number, percent: number): number => Math.min(grossPaise, Math.round((grossPaise * percent) / 100));
