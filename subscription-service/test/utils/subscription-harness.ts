/*
 * This service, for other services' tests: the real app over its own throwaway database, so those tests run the services as
 * they run in production. Tests only. The caller sets USER_SERVICE_URL (who an account is) and PAYMENT_SERVICE_URL before the
 * first request.
 */
import "reflect-metadata";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { ConfigService } from "@nestjs/config";
import clientsConfig from "../../src/clients/config/clients.config";
import { HttpPaymentClient } from "../../src/clients/payment/http-payment.client";
import { PaymentClient } from "../../src/clients/payment/payment.client";
import { HttpUserClient } from "../../src/clients/user/http-user.client";
import { UserClient } from "../../src/clients/user/user.client";
import { READY_ID } from "../../src/subscriptions/domain/subscription-meta";
import { SubscriptionRelationalRepository } from "../../src/subscriptions/infrastructure/persistence/relational/repositories/subscription.repository";
import { OwnerSubscription, SubscriptionMeta, SubscriptionPlan } from "./subscription-models";
import { database, startTestApp } from "./test-app";
import { createTestDatabase, dropTestDatabase } from "./test-postgres";

/** The addresses the gateway sends to this service. */
export const PUBLIC_PATHS =
  /^\/((owner\/subscription\/(plans|current|history|select|cancel|commission\/accept)|admin\/subscriptions\/(plans|owners|summary)(\/[^?]*)?)|admin\/owners\/[^/?]+\/subscription)(\?.*)?$/;

const config = () => new ConfigService({ clients: clientsConfig() });

/* The real clients, each made for its first call: only then does the caller know the other services' addresses. */
class LateUserClient extends UserClient {
  private client?: HttpUserClient;
  private get real(): HttpUserClient {
    return (this.client ??= new HttpUserClient(config()));
  }
  account(userId: string) {
    return this.real.account(userId);
  }
  owners() {
    return this.real.owners();
  }
}
class LatePaymentClient extends PaymentClient {
  private client?: HttpPaymentClient;
  private get real(): HttpPaymentClient {
    return (this.client ??= new HttpPaymentClient(config()));
  }
  view(subscriptionId: string | null) {
    return this.real.view(subscriptionId);
  }
  list(ownerId: string) {
    return this.real.list(ownerId);
  }
  abandon(subscriptionId: string, reason: string) {
    return this.real.abandon(subscriptionId, reason);
  }
  totals() {
    return this.real.totals();
  }
  legacyPlanCount() {
    return this.real.legacyPlanCount();
  }
}

export async function startSubscription(databaseUrl: string) {
  await createTestDatabase(databaseUrl);
  process.env.APP_ENV ??= "test";
  // Read when the app starts, so another service's tests may set their own afterwards.
  process.env.DATABASE_URL = databaseUrl;
  const app = await startTestApp((module) => module.overrideProvider(UserClient).useClass(LateUserClient).overrideProvider(PaymentClient).useClass(LatePaymentClient));
  // A test platform has no older plans to bring over, so nothing is asked of the payment service.
  await SubscriptionMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
  const server = app.getHttpServer() as Server;
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    /** Answers one request that another server took. */
    handle: app.getHttpAdapter().getInstance() as unknown as (req: IncomingMessage, res: ServerResponse) => void,
    pool: () => database().pool,
    SubscriptionPlan,
    OwnerSubscription,
    /** The class the running service uses, for tests that break single steps of it through its prototype. */
    SubscriptionRepository: SubscriptionRelationalRepository,
    async stop(): Promise<void> {
      server.closeAllConnections();
      await app.close();
      await dropTestDatabase(databaseUrl);
    },
  };
}
