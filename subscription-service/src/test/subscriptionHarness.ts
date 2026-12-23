/*
 * This service, for other services' tests: its real routes over its own throwaway database, so those tests run the services
 * as they run in production. Tests only. The caller sets USER_SERVICE_URL (who an account is) and PAYMENT_SERVICE_URL before
 * the first request.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { closePool, createSchema, pool } from "../config/db";
import { getDependencies } from "../config/dependencies";
import { READY_ID } from "../models/subscriptionMeta.model";
import { SubscriptionRepository } from "../repositories/subscription.repository";
import { handle } from "./app";
import { OwnerSubscription, SubscriptionMeta, SubscriptionPlan } from "./subscriptionModels";
import { createTestDatabase, dropTestDatabase } from "./testPostgres";

/** The addresses the gateway sends to this service. */
export const PUBLIC_PATHS =
  /^\/((owner\/subscription\/(plans|current|history|select|cancel|commission\/accept)|admin\/subscriptions\/(plans|owners|summary)(\/[^?]*)?)|admin\/owners\/[^/?]+\/subscription)(\?.*)?$/;

export async function startSubscription(databaseUrl: string) {
  await createTestDatabase(databaseUrl);
  process.env.APP_ENV ??= "test";
  // This service's pool reads DATABASE_URL when it is made, which is now.
  process.env.DATABASE_URL = databaseUrl;
  await createSchema();
  // A test platform has no older plans to bring over, so nothing is asked of the payment service.
  await SubscriptionMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
  const server: Server = createServer(handle);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    handle,
    pool,
    SubscriptionPlan,
    OwnerSubscription,
    SubscriptionRepository,
    /** The running service's own objects, for tests that call them directly. */
    get dependencies() {
      return getDependencies();
    },
    async stop(): Promise<void> {
      server.closeAllConnections();
      server.close();
      await closePool();
      await dropTestDatabase(databaseUrl);
    },
  };
}
