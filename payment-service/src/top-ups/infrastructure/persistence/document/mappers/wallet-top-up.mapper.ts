import type { WalletTopUp } from "../../../../domain/wallet-top-up";
import type { WalletTopUpSchemaClass } from "../entities/wallet-top-up.schema";

export class WalletTopUpMapper {
  static toDomain(this: void, raw: WalletTopUpSchemaClass): WalletTopUp {
    return {
      _id: raw._id,
      userId: raw.userId,
      amountPaise: raw.amountPaise,
      currency: raw.currency,
      status: raw.status,
      orderId: raw.orderId,
      providerPaymentId: raw.providerPaymentId,
      mode: raw.mode,
      capturedAt: raw.capturedAt,
      creditedAt: raw.creditedAt,
      checkAt: raw.checkAt,
      checks: raw.checks,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  }
}
