import type { Types } from "mongoose";
import type { ICommissionTransaction } from "../models/subscription.model.js";
import type { SubscriptionRepository } from "../repositories/subscription.repository.js";

/** The parts of a booking the commission needs. */
export interface CommissionBooking {
  _id: Types.ObjectId;
  ownerId?: Types.ObjectId;
  stationId: Types.ObjectId;
  userId: Types.ObjectId;
}

export interface CommissionSplit {
  /** What the owner is credited. The whole amount when no commission applies. */
  netPaise: number;
  /** Null when the owner is not on the commission plan. */
  record: ICommissionTransaction | null;
  /** True when this booking was already processed, so nothing may be credited again. */
  alreadyProcessed: boolean;
}

/** The commission on an amount, in whole paise, rounded half up. Never more than the amount. */
export const commissionFor = (grossPaise: number, percent: number): number => Math.min(grossPaise, Math.round((grossPaise * percent) / 100));

export class CommissionService {
  constructor(private _repo: SubscriptionRepository) {}

  /**
   * Splits a successfully paid charging transaction. The percentage comes from the owner's own accepted snapshot,
   * never from the request. A unique record per booking makes this safe to call twice.
   */
  async split(booking: CommissionBooking, grossPaise: number): Promise<CommissionSplit> {
    if (!booking.ownerId || grossPaise <= 0) return { netPaise: grossPaise, record: null, alreadyProcessed: false };
    const sub = await this._repo.findByStatus(booking.ownerId, "active");
    const percent = sub?.planType === "commission" ? sub.pricing.commissionPercent : undefined;
    if (!sub || percent === undefined) return { netPaise: grossPaise, record: null, alreadyProcessed: false };

    const commissionPaise = commissionFor(grossPaise, percent);
    const record = await this._repo.createCommission({
      ownerId: booking.ownerId,
      subscriptionId: sub._id,
      bookingId: booking._id,
      stationId: booking.stationId,
      driverId: booking.userId,
      grossPaise,
      commissionPercent: percent,
      originalCommissionPaise: commissionPaise,
      commissionPaise,
      ownerNetPaise: grossPaise - commissionPaise,
      refundedPaise: 0,
      status: "accrued",
      settlement: "pending_owner_credit",
      adjustments: [],
    });
    if (!record) return { netPaise: 0, record: null, alreadyProcessed: true };
    return { netPaise: record.ownerNetPaise, record, alreadyProcessed: false };
  }

  /** The owner's wallet now holds the net amount, so the commission has been retained by the platform. */
  async markCredited(recordId: Types.ObjectId, walletTransactionId: string | null): Promise<void> {
    await this._repo.updateCommission(recordId, null, { settlement: "retained", ...(walletTransactionId ? { ownerWalletTransactionId: walletTransactionId } : {}) });
  }

  /**
   * A refund to the driver after payment. The commission shrinks in proportion to what is left of the payment, and a
   * full refund reverses it completely. Returns how much less the owner now keeps (what a refund flow should take back
   * from the owner's wallet), or null when the booking carried no commission.
   */
  async adjustForRefund(bookingId: Types.ObjectId | string, refundPaise: number): Promise<{ record: ICommissionTransaction; ownerNetDeltaPaise: number } | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const rec = await this._repo.findCommissionByBooking(bookingId);
      if (!rec) return null;
      const refund = Math.min(Math.max(0, Math.floor(refundPaise)), rec.grossPaise - rec.refundedPaise);
      if (refund === 0) return { record: rec, ownerNetDeltaPaise: 0 };

      const refunded = rec.refundedPaise + refund;
      const remaining = rec.grossPaise - refunded;
      const commissionPaise = Math.round((rec.originalCommissionPaise * remaining) / rec.grossPaise);
      const ownerNetPaise = remaining - commissionPaise;
      const updated = await this._repo.updateCommission(
        rec._id,
        rec.refundedPaise,
        { refundedPaise: refunded, commissionPaise, ownerNetPaise, status: remaining === 0 ? "reversed" : "partially_refunded" },
        { adjustments: { refundedPaise: refund, commissionReversedPaise: rec.commissionPaise - commissionPaise, at: new Date() } },
      );
      if (updated) return { record: updated, ownerNetDeltaPaise: ownerNetPaise - rec.ownerNetPaise };
    }
    throw new Error("Commission record changed while adjusting for a refund.");
  }
}
