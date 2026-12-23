/*
 * This service and the subscription service beside it, for the booking service's and the server's tests: their real routes
 * over their own throwaway databases, so those tests run the services as they run in production. Tests only. The caller sets
 * USER_SERVICE_URL (who an account is) and WALLET_SERVICE_URL before the first request.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { getDependencies } from "../config/dependencies";
import { getEnv } from "../config/env";
import * as paymentModels from "../models/payment.model";
import { PaymentMeta, READY_ID } from "../models/paymentMeta.model";
import { PaymentRepository } from "../repositories/payment.repository";
import { SubscriptionClient } from "../services/clients/subscription.client";
import { CommissionService } from "../services/payment/commission.service";
import { WalletPlanPayments } from "../services/payment/walletPlanPayments";
import { handle as paymentHandle } from "./app";
import { SUBSCRIPTION_PATHS, startTestSubscriptions } from "./subscriptionService";
import { assertTestDatabase } from "./testDatabase";

/** The addresses the gateway sends to these two services. */
export const PUBLIC_PATHS = /^\/((owner\/subscription|admin\/subscriptions|webhooks)(\/[^?]*)?|admin\/owners\/[^/?]+\/subscription)(\?.*)?$/;

export async function startPayment(databaseUri: string) {
  assertTestDatabase(databaseUri);
  process.env.APP_ENV ??= "test";
  await mongoose.connect(databaseUri);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  // A test platform has no older payments to bring over, so nothing is asked of the server.
  await PaymentMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
  const subscriptions = await startTestSubscriptions(databaseUri.replace(/_test(\?.*)?$/, "_plans_test$1"));
  const handle = (req: IncomingMessage, res: ServerResponse) => (SUBSCRIPTION_PATHS.test(req.url ?? "") ? subscriptions.handle(req, res) : paymentHandle(req, res));
  const server: Server = createServer(paymentHandle);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.PAYMENT_SERVICE_URL = url;
  return {
    url,
    /** As the gateway routes: a plan address to the subscription service, the rest to this one. */
    handle,
    mongoose,
    connection: mongoose.connection,
    models: { ...paymentModels, SubscriptionPlan: subscriptions.SubscriptionPlan, OwnerSubscription: subscriptions.OwnerSubscription },
    subscriptions,
    PaymentRepository,
    CommissionService,
    WalletPlanPayments,
    /** A commission service as this one builds it, for tests that call it directly. */
    commissionService(simulated = false): CommissionService {
      const env = getEnv();
      return new CommissionService(new PaymentRepository(), new SubscriptionClient(subscriptions.url, env.INTERNAL_SERVICE_KEY), simulated);
    },
    /** The running service's own objects, for tests that call them directly. */
    get dependencies() {
      return getDependencies();
    },
    async stop(): Promise<void> {
      server.closeAllConnections();
      server.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await subscriptions.stop();
    },
  };
}
