import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { SUBSCRIPTION_ROUTES } from "../../constants/routes";
import { OperationClient } from "../operation.client";
import { type AppliedPayment, type CommissionTerms, type PlanDescription, type PlanPaymentRef, type PlanRecords, type PlanSnapshot, SubscriptionClient } from "./subscription.client";

export class SubscriptionUnavailableError extends Error {
  constructor(reason: string) {
    super(`The subscription service did not answer: ${reason}`);
    this.name = "SubscriptionUnavailableError";
  }
}

@Injectable()
export class HttpSubscriptionClient extends SubscriptionClient {
  private readonly operations: OperationClient;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    const { subscriptionServiceUrl, internalServiceKey } = configService.getOrThrow("clients", { infer: true });
    this.operations = new OperationClient((operation) => subscriptionServiceUrl + SUBSCRIPTION_ROUTES.operation(`subscriptions.${operation}`), internalServiceKey);
  }

  async prepareToPay(ownerId: string): Promise<void> {
    await this.operations.run(SubscriptionUnavailableError, "prepareToPay", ownerId);
  }

  pendingForPayment(ownerId: string, subscriptionId: string): Promise<PlanSnapshot> {
    return this.operations.run(SubscriptionUnavailableError, "pendingForPayment", ownerId, subscriptionId);
  }

  renewable(ownerId: string): Promise<PlanSnapshot> {
    return this.operations.run(SubscriptionUnavailableError, "renewable", ownerId);
  }

  stillDue(ref: PlanPaymentRef): Promise<boolean> {
    return this.operations.run(SubscriptionUnavailableError, "stillDue", ref);
  }

  applyPayment(ref: PlanPaymentRef): Promise<AppliedPayment | null> {
    return this.operations.run(SubscriptionUnavailableError, "applyPayment", ref);
  }

  describe(subscriptionId: string): Promise<PlanDescription | null> {
    return this.operations.run(SubscriptionUnavailableError, "describe", subscriptionId);
  }

  records(subscriptionId: string): Promise<PlanRecords | null> {
    return this.operations.run(SubscriptionUnavailableError, "records", subscriptionId);
  }

  commissionTerms(ownerId: string): Promise<CommissionTerms | null> {
    return this.operations.run(SubscriptionUnavailableError, "commissionTerms", ownerId);
  }
}
