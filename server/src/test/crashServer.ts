/*
 * The real server (src/server.ts), which kills itself with SIGKILL straight after one chosen database write, for the
 * process-kill tests. SIGKILL runs no handler, `finally` or shutdown code, so what is left is what a dead process leaves.
 * Test only: refuses anything but a throwaway database, and is not part of the build.
 */
import { assertTestDatabase } from "./testDatabase.js";

assertTestDatabase(process.env.MONGODB_URI ?? "");

const { SubscriptionRepository } = await import("../modules/subscription/repositories/subscription.repository.js");
const { WalletService } = await import("../modules/wallet/services/wallet.service.js");
const { WalletRepository } = await import("../modules/wallet/repositories/wallet.repository.js");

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
  debit: [WalletService.prototype, "debitPlanOnce"],
  history: [WalletService.prototype, "recordPlanDebit"],
  previousEnded: [SubscriptionRepository.prototype, "transition", (a) => (a[2] as { status?: string }).status === "ended" && !!(a[2] as { endedReason?: string }).endedReason?.startsWith("Switched")],
  applied: [SubscriptionRepository.prototype, "applyPayment", (_a, r) => r === true],
  revenue: [SubscriptionRepository.prototype, "creditRevenue"],
  paid: [SubscriptionRepository.prototype, "settlePayment", (a) => (a[1] as { status?: string }).status === "paid"],
  settled: [WalletService.prototype, "settleEnergyMarker"],
  fenced: [WalletRepository.prototype, "fenceEnergyDebit", (_a, r) => r === true],
  refused: [SubscriptionRepository.prototype, "refusePayment", (_a, r) => r === true],
  refundCredited: [WalletRepository.prototype, "creditEnergyOnce", (a) => String(a[2]).endsWith("#refund")],
  refundLine: [WalletService.prototype, "refundOnce"],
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

await import("../server.js");
