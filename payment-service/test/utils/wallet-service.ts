/*
 * The wallet service (wallet-service/) beside this one's tests: its real routes over a throwaway database of its own. Needs
 * its packages installed (`npm ci` in wallet-service/). It is loaded by a path held in a variable, so this project's type
 * check does not reach into another; what the tests use of it is described here.
 */
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "../../../wallet-service/test/utils/wallet-harness.ts");

/** A history line, as far as these tests look at one. */
export interface WalletLine {
  type: string;
  direction: string;
  amountPaise: number;
  requestKey?: string;
  note?: string;
}
export interface TestWallet {
  url: string;
  /** Answers one request as the wallet service does. */
  handle(req: IncomingMessage, res: ServerResponse): void;
  Wallet: any;
  WalletTransaction: any;
  service: any;
  repository: any;
  stop(): Promise<void>;
}

/** The addresses the gateway sends to the wallet service. */
export const WALLET_PATHS = /^\/(owner\/)?wallet(\/topup)?\/?(\?.*)?$/;

/** Start it before this service's configuration is read. USER_SERVICE_URL must be set by the first request. */
export async function startTestWallet(): Promise<TestWallet> {
  const { startWallet } = (await import(/* @vite-ignore */ HARNESS)) as { startWallet: (uri: string) => Promise<TestWallet> };
  // PostgreSQL, on the port the wallet service's tests use (TEST_DATABASE_URL says otherwise).
  const server = process.env.TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5433";
  const wallet = await startWallet(new URL(`/evspot_wallet_${randomBytes(6).toString("hex")}_test`, server).toString());
  process.env.WALLET_SERVICE_URL = wallet.url;
  return wallet;
}
