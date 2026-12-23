/* The payment service, as this server calls it: see OperationClient. */
import { OperationClient } from "../../shared/clients/operationClient.js";
import type { IDailyTotal, IModeTotal, IPlanFigures, IRawCommission, IRawRevenue } from "../admin/interfaces/repository/IAdminDashboardRepository.js";
import type { ILiveOwner } from "./payment.types.js";

/** Short: the map waits for it. */
const TIMEOUT_MS = 4_000;

export class PaymentClient extends OperationClient implements IPlanFigures {
  constructor(baseUrl: string, serviceKey: string) {
    super("payment", baseUrl, serviceKey, TIMEOUT_MS);
  }

  ownerHasLiveSubscription(ownerId: string): Promise<boolean> {
    return this.call("subscriptions.ownerHasLiveSubscription", ownerId);
  }
  liveOwners(): Promise<ILiveOwner[]> {
    return this.call("subscriptions.liveOwners");
  }

  revenueByMode(): Promise<IModeTotal[]> {
    return this.call("figures.revenueByMode");
  }
  commissionByMode(): Promise<IModeTotal[]> {
    return this.call("figures.commissionByMode");
  }
  dailyRevenue(since: Date): Promise<IDailyTotal[]> {
    return this.call("figures.dailyRevenue", since);
  }
  dailyCommission(since: Date): Promise<IDailyTotal[]> {
    return this.call("figures.dailyCommission", since);
  }
  recentRevenue(limit: number): Promise<IRawRevenue[]> {
    return this.call("figures.recentRevenue", limit);
  }
  recentCommissions(limit: number): Promise<IRawCommission[]> {
    return this.call("figures.recentCommissions", limit);
  }
}
