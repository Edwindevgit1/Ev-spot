/*
 * The real service, started by its own main.ts (see crash-server.mjs), which kills itself with SIGKILL straight after one chosen database write, for the
 * process-kill tests. SIGKILL runs no handler, `finally` or shutdown code, so what is left is what a dead process leaves.
 * The wallet is the wallet service, which the test runs itself: a crash point after a wallet write is this service dying as
 * the answer arrives.
 * Test only: refuses anything but a throwaway database, and is not part of the build.
 */
import "reflect-metadata";
import { HttpSubscriptionClient } from "../../src/clients/subscription/http-subscription.client";
import { HttpWalletClient } from "../../src/clients/wallet/http-wallet.client";
import { PaymentDocumentRepository } from "../../src/payments/infrastructure/persistence/document/repositories/payment.repository";
import { assertTestDatabase } from "./test-database";

assertTestDatabase(process.env.MONGODB_URI ?? "");

type Method = (...args: never[]) => Promise<unknown>;
/** Each point: the method that makes the write, and which of its calls is meant. */
const points: Record<string, [object, string, ((args: unknown[], result: unknown) => boolean)?]> = {
  record: [PaymentDocumentRepository.prototype, "createPayment"],
  // Gateway captures. "beforeCapture" dies with nothing saved; see `before` below.
  beforeCapture: [PaymentDocumentRepository.prototype, "capturePayment"],
  captured: [PaymentDocumentRepository.prototype, "capturePayment"],
  claimed: [PaymentDocumentRepository.prototype, "claimGatewayPayment"],
  beforeReview: [PaymentDocumentRepository.prototype, "noteCapture"],
  reviewed: [PaymentDocumentRepository.prototype, "noteCapture"],
  extraNoted: [PaymentDocumentRepository.prototype, "addExtraCapture"],
  extraReturned: [PaymentDocumentRepository.prototype, "markExtraReturned"],
  debit: [HttpWalletClient.prototype, "debitPlanOnce"],
  history: [HttpWalletClient.prototype, "recordPlanDebit"],
  // The plan is the subscription service's: the process dies on hearing its answer.
  applied: [HttpSubscriptionClient.prototype, "applyPayment", (_a, r) => r !== null],
  revenue: [PaymentDocumentRepository.prototype, "creditRevenue"],
  paid: [PaymentDocumentRepository.prototype, "settlePayment", (a) => (a[1] as { status?: string }).status === "paid"],
  settled: [HttpWalletClient.prototype, "settleEnergyMarker"],
  fenced: [HttpWalletClient.prototype, "fenceEnergyDebit", (_a, r) => r === true],
  refused: [HttpSubscriptionClient.prototype, "applyPayment", (_a, r) => r === null],
  refundLine: [HttpWalletClient.prototype, "refundOnce"],
  failed: [PaymentDocumentRepository.prototype, "settlePayment", (a) => (a[1] as { status?: string }).status === "failed"],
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

// The process as it is in production: main.ts starts the app, with the methods above in place.
void import("../../src/main");
