/*
 * The real service (its startup code and routes), which kills itself with SIGKILL straight after one chosen database write, for the
 * process-kill tests. SIGKILL runs no handler, `finally` or shutdown code, so what is left is what a dead process leaves.
 * The wallet is the wallet service, which the test runs itself: a crash point after a wallet write is this service dying as
 * the answer arrives.
 * Test only: refuses anything but a throwaway database, and is not part of the build.
 */
import { createServer } from "node:http";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRouter, type RouteModule } from "./router";
import { assertTestDatabase } from "./testDatabase";

assertTestDatabase(process.env.MONGODB_URI ?? "");

const { SubscriptionRepository } = await import("../repositories/subscription.repository");
const { WalletClient } = await import("../services/clients/wallet.client");

type Method = (...args: never[]) => Promise<unknown>;
/** Each point: the method that makes the write, and which of its calls is meant. */
const points: Record<string, [object, string, ((args: unknown[], result: unknown) => boolean)?]> = {
  record: [SubscriptionRepository.prototype, "createPayment"],
  // Gateway captures. "beforeCapture" dies with nothing saved; see `before` below.
  beforeCapture: [SubscriptionRepository.prototype, "capturePayment"],
  captured: [SubscriptionRepository.prototype, "capturePayment"],
  claimed: [SubscriptionRepository.prototype, "claimGatewayPayment"],
  beforeReview: [SubscriptionRepository.prototype, "noteCapture"],
  reviewed: [SubscriptionRepository.prototype, "noteCapture"],
  extraNoted: [SubscriptionRepository.prototype, "addExtraCapture"],
  extraReturned: [SubscriptionRepository.prototype, "markExtraReturned"],
  debit: [WalletClient.prototype, "debitPlanOnce"],
  history: [WalletClient.prototype, "recordPlanDebit"],
  previousEnded: [SubscriptionRepository.prototype, "transition", (a) => (a[2] as { status?: string }).status === "ended" && !!(a[2] as { endedReason?: string }).endedReason?.startsWith("Switched")],
  applied: [SubscriptionRepository.prototype, "applyPayment", (_a, r) => r === true],
  revenue: [SubscriptionRepository.prototype, "creditRevenue"],
  paid: [SubscriptionRepository.prototype, "settlePayment", (a) => (a[1] as { status?: string }).status === "paid"],
  settled: [WalletClient.prototype, "settleEnergyMarker"],
  fenced: [WalletClient.prototype, "fenceEnergyDebit", (_a, r) => r === true],
  refused: [SubscriptionRepository.prototype, "refusePayment", (_a, r) => r === true],
  refundLine: [WalletClient.prototype, "refundOnce"],
  failed: [SubscriptionRepository.prototype, "settlePayment", (a) => (a[1] as { status?: string }).status === "failed"],
};

const at = process.env.CRASH_AT;
if (at) {
  const point = points[at];
  if (!point) throw new Error(`Unknown crash point ${at}`);
  const [owner, name, meant] = point;
  const original = (owner as Record<string, Method>)[name]!;
  (owner as Record<string, unknown>)[name] = async function (this: unknown, ...args: never[]) {
    const die = async () => {
      process.stdout.write(`\nCRASH ${at}\n`);
      process.kill(process.pid, "SIGKILL");
      await new Promise(() => undefined);
    };
    // The one point where the process dies before the write is made.
    if (at === "beforeCapture" || at === "beforeReview") await die();
    const result = await original.apply(this, args);
    if (!meant || meant(args, result)) await die();
    return result;
  };
}

// As Next.js does it: the startup code first, then the routes.
// Named in full: ".node" would be taken for the file's extension.
const { start } = (await import(new URL("../instrumentation.node.ts", import.meta.url).href)) as { start: () => Promise<void> };
await start();
const APP = fileURLToPath(new URL("../app", import.meta.url));
const modules: Record<string, RouteModule> = {};
for (const file of readdirSync(APP, { recursive: true }) as string[]) {
  if (file.endsWith("route.ts")) modules[`/${file}`] = (await import(new URL(`../app/${file}`, import.meta.url).href)) as RouteModule;
}
createServer(createRouter(modules).handle).listen(Number(process.env.PORT), () => process.stdout.write(`listening on ${process.env.PORT}\n`));
