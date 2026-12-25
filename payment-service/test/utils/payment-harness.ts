/*
 * This service and the subscription service beside it, for the booking service's tests: the real apps over their own throwaway
 * databases, so those tests run the services as they run in production. Tests only. The caller sets USER_SERVICE_URL (who an
 * account is) and WALLET_SERVICE_URL before the first request.
 */
import "reflect-metadata";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { ConfigService } from "@nestjs/config";
import mongoose from "mongoose";
import { BookingClient } from "../../src/clients/booking/booking.client";
import { HttpBookingClient } from "../../src/clients/booking/http-booking.client";
import clientsConfig from "../../src/clients/config/clients.config";
import { HttpStationClient } from "../../src/clients/station/http-station.client";
import { StationClient } from "../../src/clients/station/station.client";
import { HttpSubscriptionClient } from "../../src/clients/subscription/http-subscription.client";
import { HttpUserClient } from "../../src/clients/user/http-user.client";
import { UserClient } from "../../src/clients/user/user.client";
import type { AllConfigType } from "../../src/config/config.type";
import { CommissionService } from "../../src/payments/commission.service";
import { CommissionTransaction, GatewayCaptureReview, GatewayPaymentClaim, PaymentMeta, paymentRepository, READY_ID, RevenueEntry, SubscriptionPayment } from "./payment-models";
import { paymentsConfig } from "./plan-payments";
import { startTestSubscriptions, SUBSCRIPTION_PATHS } from "./subscription-service";
import { startTestApp } from "./test-app";
import { assertTestDatabase } from "./test-database";

/** The addresses the gateway sends to these two services. */
export const PUBLIC_PATHS = /^\/((owner\/subscription|admin\/subscriptions|webhooks)(\/[^?]*)?|admin\/dashboard|admin\/owners\/[^/?]+\/subscription)(\?.*)?$/;

const config = () => new ConfigService<AllConfigType>({ clients: clientsConfig() });

/** The real client, made for its first call: only then does the caller know the other services' addresses. */
function late<T extends object>(Client: new (configService: ConfigService<AllConfigType>) => T): T {
  let real: T | undefined;
  return new Proxy(Object.create(Client.prototype) as T, {
    get(target, name) {
      // Nest asks every provider for its lifecycle hooks, and whether it is a promise. Those must not make the client yet.
      if (!(name in target)) return undefined;
      real ??= new Client(config());
      const value: unknown = Reflect.get(real, name);
      return typeof value === "function" ? value.bind(real) : value;
    },
  });
}

export async function startPayment(databaseUri: string) {
  assertTestDatabase(databaseUri);
  process.env.APP_ENV ??= "test";
  await mongoose.connect(databaseUri);
  await mongoose.connection.dropDatabase();
  const subscriptions = await startTestSubscriptions(new URL(databaseUri).pathname.slice(1).replace(/_test$/, "_plans_test"));
  // Read when the app starts, so another service's tests may set their own afterwards.
  const before = process.env.MONGODB_URI;
  process.env.MONGODB_URI = databaseUri;
  const app = await startTestApp((module) =>
    module
      .overrideProvider(UserClient)
      .useValue(late(HttpUserClient))
      .overrideProvider(StationClient)
      .useValue(late(HttpStationClient))
      .overrideProvider(BookingClient)
      .useValue(late(HttpBookingClient)),
  );
  if (before === undefined) delete process.env.MONGODB_URI;
  else process.env.MONGODB_URI = before;
  // A test platform has no older payments to bring over.
  await PaymentMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
  const own = app.getHttpAdapter().getInstance() as unknown as (req: IncomingMessage, res: ServerResponse) => void;
  const server = app.getHttpServer() as Server;
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.PAYMENT_SERVICE_URL = url;
  return {
    url,
    /** As the gateway routes: a plan address to the subscription service, the rest to this one. */
    handle: (req: IncomingMessage, res: ServerResponse) => (SUBSCRIPTION_PATHS.test(req.url ?? "") ? subscriptions.handle(req, res) : own(req, res)),
    connection: mongoose.connection,
    models: {
      SubscriptionPayment,
      RevenueEntry,
      CommissionTransaction,
      GatewayCaptureReview,
      GatewayPaymentClaim,
      SubscriptionPlan: subscriptions.SubscriptionPlan,
      OwnerSubscription: subscriptions.OwnerSubscription,
    },
    subscriptions,
    /** A commission service as this one builds it, for tests that call it directly. */
    commissionService: (simulated = false): CommissionService => new CommissionService(paymentRepository(), new HttpSubscriptionClient(config()), paymentsConfig(simulated)),
    async stop(): Promise<void> {
      server.closeAllConnections();
      await app.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await subscriptions.stop();
    },
  };
}
