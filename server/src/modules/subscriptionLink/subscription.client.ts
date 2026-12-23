/* The subscription service, as this server calls it: see OperationClient. */
import { OperationClient } from "../../shared/clients/operationClient.js";
import type { ILiveOwner } from "./subscription.types.js";

/** Short: the map waits for it. */
const TIMEOUT_MS = 4_000;

export class SubscriptionClient extends OperationClient {
  constructor(baseUrl: string, serviceKey: string) {
    super("subscription", baseUrl, serviceKey, TIMEOUT_MS);
  }

  ownerHasLiveSubscription(ownerId: string): Promise<boolean> {
    return this.call("subscriptions.ownerHasLiveSubscription", ownerId);
  }
  liveOwners(): Promise<ILiveOwner[]> {
    return this.call("subscriptions.liveOwners");
  }
}
