import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { SUBSCRIPTION_ROUTES } from "../../constants/routes";
import { OperationClient } from "../operation.client";
import { SubscriptionClient } from "./subscription.client";

@Injectable()
export class HttpSubscriptionClient extends SubscriptionClient {
  private readonly operations: OperationClient;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    const { subscriptionServiceUrl, internalServiceKey } = configService.getOrThrow("clients", { infer: true });
    this.operations = new OperationClient("subscription service", (operation) => subscriptionServiceUrl + SUBSCRIPTION_ROUTES.operation(operation), internalServiceKey);
  }

  ownerSubscribed(ownerId: string): Promise<boolean> {
    return this.operations.call("subscriptions.ownerHasLiveSubscription", ownerId);
  }
}
