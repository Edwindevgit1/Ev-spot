/*
 * The wallet service (wallet-service/) beside this server's tests: its real routes over a throwaway database of its own.
 * Needs the wallet service's packages installed (`npm ci` in wallet-service/).
 *
 * It is loaded by a path held in a variable, so this server's type check does not reach into another project, whose module
 * rules differ. What the tests use of it is therefore described here.
 */
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { useWalletDatabase } from "../modules/reconciliation/records.js";
import { startTestUsers } from "./users.js";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "../../../wallet-service/src/test/walletHarness.ts");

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
  connection: { db?: unknown };
  Wallet: any;
  WalletTransaction: any;
  service: any;
  repository: any;
  stop(): Promise<void>;
}

export const WALLET_PATHS = /^\/(owner\/)?wallet(\/topup)?\/?(\?.*)?$/;

/** Start it before the app is imported: the app reads the wallet's address when it loads. */
export async function startTestWallet(): Promise<TestWallet> {
  await startTestUsers();

  const { startWallet } = (await import(/* @vite-ignore */ HARNESS)) as { startWallet: (uri: string) => Promise<TestWallet> };
  const wallet = await startWallet(`mongodb://127.0.0.1:27018/evspot_wallet_${randomBytes(6).toString("hex")}_test`);
  process.env.WALLET_SERVICE_URL = wallet.url;
  useWalletDatabase(wallet.connection.db as never);

  return wallet;
}
