import { Injectable } from "@nestjs/common";
import { CommissionService } from "./commission.service";
import { PaymentMetaRepository } from "./infrastructure/persistence/payment-meta.repository";
import { PaymentRepository } from "./infrastructure/persistence/payment.repository";
import { PlanPaymentsService } from "./plan-payments.service";

export type PaymentOperation = (...args: any[]) => Promise<unknown>;

/**
 * What the other services may ask of this one: a fixed list, nothing else. The booking service asks what the platform keeps
 * of a session; the subscription service what an owner's plan pages show of money, and tells it when a selection is over.
 */
@Injectable()
export class PaymentOperationsService {
  private readonly operations: ReadonlyMap<string, PaymentOperation>;

  constructor(commissionService: CommissionService, paymentRepository: PaymentRepository, planPaymentsService: PlanPaymentsService, paymentMetaRepository: PaymentMetaRepository) {
    this.operations = new Map<string, PaymentOperation>([
      ["commission.split", (session, grossPaise) => commissionService.split(session, grossPaise)],
      ["commission.decideFor", (session, grossPaise) => commissionService.decideFor(session, grossPaise)],
      ["commission.findFor", (sessionId) => commissionService.findFor(sessionId)],
      ["commission.markCredited", (recordId, walletTransactionId) => commissionService.markCredited(recordId, walletTransactionId)],
      ["payments.view", (subscriptionId) => planPaymentsService.view(subscriptionId ? String(subscriptionId) : null)],
      ["payments.list", (ownerId) => planPaymentsService.listFor(String(ownerId))],
      ["payments.abandon", (subscriptionId, reason) => planPaymentsService.abandon(String(subscriptionId), String(reason))],
      ["figures.totals", async () => ({ revenue: await paymentRepository.revenueTotals(), commission: await paymentRepository.commissionTotalsByMode() })],
      ["plans.legacyCount", () => paymentMetaRepository.movedPlanCount()],
    ]);
  }

  find(name: string): PaymentOperation | undefined {
    return this.operations.get(name);
  }
}
