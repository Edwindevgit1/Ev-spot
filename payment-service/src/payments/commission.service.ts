import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Types } from "mongoose";
import { SubscriptionClient } from "../clients/subscription/subscription.client";
import type { AllConfigType } from "../config/config.type";
import { commissionFor, type CommissionTransaction, type SessionKind } from "./domain/commission-transaction";
import { PaymentRepository } from "./infrastructure/persistence/payment.repository";

/** The parts of a booking or walk-in the commission needs. */
export interface CommissionBooking {
  _id: Types.ObjectId;
  /** Which kind of session this is. Left out, it is a booking. */
  sessionKind?: SessionKind;
  ownerId?: Types.ObjectId;
  stationId: Types.ObjectId;
  userId: Types.ObjectId;
}

export interface CommissionSplit {
  /** What the owner is credited. The whole amount when no commission applies. */
  netPaise: number;
  /** Null when the owner is not on the commission plan. */
  record: CommissionTransaction | null;
  /** True when this booking was already processed, so nothing may be credited again. */
  alreadyProcessed: boolean;
}

/** The platform's share of what drivers pay station owners who are on the commission plan. */
@Injectable()
export class CommissionService {
  /** Payments are pretend money, so a commission taken now is too. */
  private readonly simulated: boolean;

  constructor(
    private readonly paymentRepository: PaymentRepository,
    /** Which owners are on the commission plan, and at what percentage: the subscription service knows. */
    private readonly subscriptionClient: SubscriptionClient,
    configService: ConfigService<AllConfigType>,
  ) {
    this.simulated = configService.getOrThrow("payments.simulated", { infer: true });
  }

  /**
   * Splits a successfully paid charging transaction. The percentage comes from the owner's own accepted snapshot,
   * never from the request. A unique record per booking makes this safe to call twice.
   */
  async split(booking: CommissionBooking, grossPaise: number): Promise<CommissionSplit> {
    if (!booking.ownerId || grossPaise <= 0) return { netPaise: grossPaise, record: null, alreadyProcessed: false };
    const terms = await this.subscriptionClient.commissionTerms(booking.ownerId.toString());
    if (!terms) return { netPaise: grossPaise, record: null, alreadyProcessed: false };
    const { percent } = terms;

    const commissionPaise = commissionFor(grossPaise, percent);
    const record = await this.paymentRepository.createCommission({
      ownerId: booking.ownerId,
      subscriptionId: terms.subscriptionId,
      bookingId: booking._id,
      ...(booking.sessionKind ? { sessionKind: booking.sessionKind } : {}),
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
      ...(this.simulated ? { mode: "simulated" as const } : {}),
    });
    if (!record) return { netPaise: 0, record: null, alreadyProcessed: true };
    return { netPaise: record.ownerNetPaise, record, alreadyProcessed: false };
  }

  /**
   * The commission decision for a session's payout, safe to ask again after a crash. Returns what the owner is credited and the
   * record, if the owner is on the commission plan. The record is the authority: if one exists for the session it is used
   * as it is (never `alreadyProcessed`, which only says a record exists and nothing about whether the owner was credited:
   * whether they were is the wallet's marker, and the record's `settlement`, which stays `pending_owner_credit` until markCredited).
   * A record for the same session with another gross amount is refused loudly instead of used.
   */
  async decideFor(session: CommissionBooking, grossPaise: number): Promise<{ netPaise: number; record: CommissionTransaction | null }> {
    const existing = await this.paymentRepository.findCommissionByBooking(session._id);
    if (existing) return this.use(existing, grossPaise);
    const split = await this.split(session, grossPaise);
    if (split.record) return { netPaise: split.netPaise, record: split.record };
    if (split.alreadyProcessed) {
      // Another worker made the record between our look and our create.
      const made = await this.paymentRepository.findCommissionByBooking(session._id);
      if (!made) throw new Error(`Commission for ${session._id.toString()} was reported as made but cannot be found.`);
      return this.use(made, grossPaise);
    }
    return { netPaise: grossPaise, record: null };
  }

  /** The commission record for a session (booking or walk-in), if there is one. */
  async findFor(sessionId: Types.ObjectId | string): Promise<CommissionTransaction | null> {
    return await this.paymentRepository.findCommissionByBooking(sessionId);
  }

  private use(record: CommissionTransaction, grossPaise: number): { netPaise: number; record: CommissionTransaction } {
    if (record.grossPaise !== grossPaise) throw new Error(`The commission record for ${record.bookingId.toString()} is for ${record.grossPaise} paise, not ${grossPaise}.`);
    return { netPaise: record.ownerNetPaise, record };
  }

  /** The owner's wallet now holds the net amount, so the commission has been retained by the platform. */
  async markCredited(recordId: Types.ObjectId, walletTransactionId: string | null): Promise<void> {
    await this.paymentRepository.updateCommission(recordId, null, { settlement: "retained", ...(walletTransactionId ? { ownerWalletTransactionId: walletTransactionId } : {}) });
  }

  /**
   * A refund to the driver after payment. The commission shrinks in proportion to what is left of the payment, and a
   * full refund reverses it completely. Returns how much less the owner now keeps (what a refund flow should take back
   * from the owner's wallet), or null when the booking carried no commission.
   */
  async adjustForRefund(bookingId: Types.ObjectId | string, refundPaise: number): Promise<{ record: CommissionTransaction; ownerNetDeltaPaise: number } | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const rec = await this.paymentRepository.findCommissionByBooking(bookingId);
      if (!rec) return null;
      const refund = Math.min(Math.max(0, Math.floor(refundPaise)), rec.grossPaise - rec.refundedPaise);
      if (refund === 0) return { record: rec, ownerNetDeltaPaise: 0 };

      const refunded = rec.refundedPaise + refund;
      const remaining = rec.grossPaise - refunded;
      const commissionPaise = Math.round((rec.originalCommissionPaise * remaining) / rec.grossPaise);
      const ownerNetPaise = remaining - commissionPaise;
      const updated = await this.paymentRepository.updateCommission(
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
