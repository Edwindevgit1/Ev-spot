/*
 * This service, for the booking and payment services' tests: its real routes over its own throwaway database, so
 * those tests run the services as they run in production. Tests only. The caller sets USER_SERVICE_URL (who an account
 * is) before the first request.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { getDependencies } from "../config/dependencies";
import { Wallet, WalletTransaction } from "../models/wallet.model";
import { READY_ID, WalletMeta } from "../models/walletMeta.model";
import { handle } from "./app";
import { assertTestDatabase } from "./testDatabase";

/** The addresses the gateway sends to this service. */
export const PUBLIC_PATHS = /^\/((owner\/)?wallet(\/topup)?|admin\/payments\/ledger|admin\/users\/[^/?]+\/transactions)\/?(\?.*)?$/;

export async function startWallet(databaseUri: string) {
  assertTestDatabase(databaseUri);
  process.env.APP_ENV ??= "test";
  await mongoose.connect(databaseUri);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  // A test platform has no older wallets to bring over.
  await WalletMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
  const server: Server = createServer(handle);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    handle,
    mongoose,
    connection: mongoose.connection,
    Wallet,
    WalletTransaction,
    /** The running service's own objects, for tests that call them directly. */
    get service() {
      return getDependencies().walletService;
    },
    get repository() {
      return getDependencies().repository;
    },
    async stop(): Promise<void> {
      server.closeAllConnections();
      server.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}
