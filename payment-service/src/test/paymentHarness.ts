/*
 * This service, for the booking service's and the server's tests: its real routes over its own throwaway database, so
 * those tests run the services as they run in production. Tests only. The caller sets USER_SERVICE_URL (who an account is)
 * and WALLET_SERVICE_URL before the first request.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { getDependencies } from "../config/dependencies";
import * as models from "../models/subscription.model";
import { PaymentMeta, READY_ID } from "../models/paymentMeta.model";
import { SubscriptionRepository } from "../repositories/subscription.repository";
import { CommissionService } from "../services/subscription/commission.service";
import { WalletPlanPayments } from "../services/subscription/walletPlanPayments";
import { handle } from "./app";
import { assertTestDatabase } from "./testDatabase";

/** The addresses the gateway sends to this service. */
export const PUBLIC_PATHS = /^\/((owner\/subscription|admin\/subscriptions|webhooks)(\/[^?]*)?|admin\/owners\/[^/?]+\/subscription)(\?.*)?$/;

export async function startPayment(databaseUri: string) {
  assertTestDatabase(databaseUri);
  process.env.APP_ENV ??= "test";
  await mongoose.connect(databaseUri);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  // A test platform has no older plans to bring over, so nothing is asked of the server.
  await PaymentMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
  const server: Server = createServer(handle);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    handle,
    mongoose,
    connection: mongoose.connection,
    models,
    SubscriptionRepository,
    CommissionService,
    WalletPlanPayments,
    /** The running service's own objects, for tests that call them directly. */
    get dependencies() {
      return getDependencies();
    },
    async stop(): Promise<void> {
      server.closeAllConnections();
      server.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}
