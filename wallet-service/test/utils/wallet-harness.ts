/*
 * This service, for the booking and payment services' tests: the real app over its own throwaway database, so those tests
 * run the services as they run in production. Tests only. The caller sets USER_SERVICE_URL (who an account is) before the
 * first request.
 */
import "reflect-metadata";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { ConfigService } from "@nestjs/config";
import clientsConfig from "../../src/clients/config/clients.config";
import { HttpUserClient } from "../../src/clients/user/http-user.client";
import { UserClient } from "../../src/clients/user/user.client";
import { READY_ID } from "../../src/wallets/domain/wallet-meta";
import { WalletRepository } from "../../src/wallets/infrastructure/persistence/wallet.repository";
import { WalletService } from "../../src/wallets/wallet.service";
import { database, startTestApp } from "./test-app";
import { createTestDatabase, dropTestDatabase } from "./test-postgres";
import { Wallet, WalletMeta, WalletTransaction } from "./wallet-models";

/** The addresses the gateway sends to this service. */
export const PUBLIC_PATHS = /^\/((owner\/)?wallet(\/topup)?|admin\/payments\/ledger|admin\/users\/[^/?]+\/transactions)\/?(\?.*)?$/;

/** The real client, made for the first call: only then does the caller know the user service's address. */
class LateUserClient extends UserClient {
  private client?: HttpUserClient;
  private get real(): HttpUserClient {
    return (this.client ??= new HttpUserClient(new ConfigService({ clients: clientsConfig() })));
  }
  account(userId: string) {
    return this.real.account(userId);
  }
  accounts(userIds: string[]) {
    return this.real.accounts(userIds);
  }
}

export async function startWallet(databaseUrl: string) {
  await createTestDatabase(databaseUrl);
  process.env.APP_ENV ??= "test";
  // Read when the app starts, so another service's tests may set their own afterwards.
  process.env.DATABASE_URL = databaseUrl;
  const app = await startTestApp((module) => module.overrideProvider(UserClient).useClass(LateUserClient));
  // A test platform has no older wallets to bring over.
  await WalletMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
  const server = app.getHttpServer() as Server;
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    /** Answers one request that another server took. */
    handle: app.getHttpAdapter().getInstance() as unknown as (req: IncomingMessage, res: ServerResponse) => void,
    pool: () => database().pool,
    Wallet,
    WalletTransaction,
    /** The running service's own objects, for tests that call them directly. */
    service: app.get(WalletService),
    repository: app.get(WalletRepository),
    async stop(): Promise<void> {
      server.closeAllConnections();
      await app.close();
      await dropTestDatabase(databaseUrl);
    },
  };
}
