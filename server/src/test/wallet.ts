/*
 * The wallet service (wallet-service/) beside this server's tests: its real routes over a throwaway database of its own,
 * and a stand-in for the user service that answers from this server's copy of accounts. Needs the wallet service's packages
 * installed (`npm ci` in wallet-service/).
 *
 * It is loaded by a path held in a variable, so this server's type check does not reach into another project, whose module
 * rules differ. What the tests use of it is therefore described here.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { useWalletDatabase } from "../modules/reconciliation/records.js";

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
  const { User } = await import("../modules/auth/models/user/user.model.js");
  const users = createServer((req, res) => {
    void (async () => {
      const id = (req.url ?? "").split("/")[3] ?? "";
      const user = /^[a-f0-9]{24}$/.test(id) ? await User.findById(id) : null;
      const account = user && { id, name: user.name, email: user.email, role: user.role, blocked: !!user.blocked, createdAt: new Date().toISOString() };
      res.writeHead(account ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify({ success: !!account, data: { account } }));
    })().catch((e: unknown) => res.destroy(e as Error));
  });
  await new Promise<void>((done) => users.listen(0, "127.0.0.1", done));
  process.env.USER_SERVICE_URL = `http://127.0.0.1:${(users.address() as AddressInfo).port}`;

  const { startWallet } = (await import(/* @vite-ignore */ HARNESS)) as { startWallet: (uri: string) => Promise<TestWallet> };
  const wallet = await startWallet(`mongodb://127.0.0.1:27018/evspot_wallet_${randomBytes(6).toString("hex")}_test`);
  process.env.WALLET_SERVICE_URL = wallet.url;
  useWalletDatabase(wallet.connection.db as never);

  const stop = wallet.stop;
  return Object.assign(wallet, {
    async stop(): Promise<void> {
      users.closeAllConnections();
      users.close();
      await stop();
    },
  });
}
