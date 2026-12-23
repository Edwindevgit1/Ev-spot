/*
 * The subscription service (subscription-service/) beside this one's tests: its real routes over a throwaway database of its
 * own, because a plan payment is made by the two together. Needs its packages installed (`npm ci` in subscription-service/).
 * It is loaded by a path held in a variable, so this project's type check does not reach into another; what the tests use of
 * it is described here.
 */
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "../../../subscription-service/src/test/subscriptionHarness.ts");

export interface TestSubscriptions {
  url: string;
  /** Answers one request as the subscription service does. */
  handle(req: IncomingMessage, res: ServerResponse): void;
  pool: any;
  SubscriptionPlan: any;
  OwnerSubscription: any;
  SubscriptionRepository: any;
  dependencies: any;
  stop(): Promise<void>;
}

/** The addresses the gateway sends to the subscription service. */
export const SUBSCRIPTION_PATHS =
  /^\/((owner\/subscription\/(plans|current|history|select|cancel|commission\/accept)|admin\/subscriptions\/(plans|owners|summary)(\/[^?]*)?)|admin\/owners\/[^/?]+\/subscription)(\?.*)?$/;

/** Start it before this service's configuration is read. USER_SERVICE_URL and PAYMENT_SERVICE_URL must be set by the first request. */
export async function startTestSubscriptions(name = `evspot_subscription_${randomBytes(6).toString("hex")}_test`): Promise<TestSubscriptions> {
  // PostgreSQL, on the port the subscription service's tests use (TEST_DATABASE_URL says otherwise).
  const databaseUrl = new URL(`/${name}`, process.env.TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5433").toString();
  const { startSubscription } = (await import(/* @vite-ignore */ HARNESS)) as { startSubscription: (url: string) => Promise<TestSubscriptions> };
  const subscriptions = await startSubscription(databaseUrl);
  process.env.SUBSCRIPTION_SERVICE_URL = subscriptions.url;
  return subscriptions;
}
