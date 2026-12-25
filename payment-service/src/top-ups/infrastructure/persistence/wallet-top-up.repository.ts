import type { Types } from "mongoose";
import type { PaymentMode } from "../../../payments/domain/payment-mode";
import type { WalletTopUp } from "../../domain/wallet-top-up";

export abstract class WalletTopUpRepository {
  abstract create(data: Pick<WalletTopUp, "amountPaise" | "currency" | "orderId" | "mode"> & { _id: Types.ObjectId; userId: string; checkAt: Date }): Promise<WalletTopUp>;

  abstract find(id: string): Promise<WalletTopUp | null>;

  abstract findByOrder(orderId: string): Promise<WalletTopUp | null>;

  /** Saves which payment took the money. Null when the order already has another payment, or the payment another order. */
  abstract capture(id: Types.ObjectId, providerPaymentId: string, checkAt: Date): Promise<WalletTopUp | null>;

  /** True for the one call that found the money not yet marked as credited. */
  abstract credited(id: Types.ObjectId): Promise<boolean>;

  /**
   * What the sweep has to look at: money that was taken, whatever the keys are now, and the unpaid orders that these keys can
   * ask about.
   */
  abstract due(mode: PaymentMode | undefined, now: Date, limit: number): Promise<WalletTopUp[]>;

  /** Nobody has paid it yet: look again at `next`, or, without one, no more. */
  abstract notPaid(id: Types.ObjectId, next: Date | undefined): Promise<void>;

  abstract postpone(id: Types.ObjectId, next: Date): Promise<void>;
}
