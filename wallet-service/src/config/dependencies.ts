/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middlewares (take services).
 */
import { AdminWalletController } from "../controllers/adminWallet.controller";
import { HealthController } from "../controllers/health.controller";
import { InternalWalletController } from "../controllers/internalWallet.controller";
import { WalletController } from "../controllers/wallet.controller";
import { AuthMiddleware } from "../middlewares/auth.middleware";
import { InternalServiceMiddleware } from "../middlewares/internalService.middleware";
import { RateLimitMiddleware } from "../middlewares/rateLimit.middleware";
import { WalletRepository } from "../repositories/wallet.repository";
import { TokenService } from "../services/auth/token.service";
import { AdminWalletService } from "../services/admin/adminWallet.service";
import { UserServiceClient } from "../services/clients/userService.client";
import { ImportGate } from "../services/migration/importGate";
import { WalletService } from "../services/wallet/wallet.service";
import { walletOperations } from "../services/wallet/walletOperations";
import ConnectDB from "./db";
import { type Env, getEnv } from "./env";

function build(env: Env) {
  const repository = new WalletRepository();
  const walletService = new WalletService(repository, env.paymentsSimulated);
  const users = new UserServiceClient(env.USER_SERVICE_URL, env.INTERNAL_SERVICE_KEY);
  return {
    repository,
    walletService,
    importGate: new ImportGate(env.LEGACY_DATA === "none"),
    adminWalletController: new AdminWalletController(new AdminWalletService(repository, users)),
    walletController: new WalletController(walletService),
    internalWalletController: new InternalWalletController(walletOperations(walletService, repository)),
    healthController: new HealthController(new ConnectDB()),
    authMiddleware: new AuthMiddleware(new TokenService(env.JWT_ACCESS_SECRET), users),
    internalServiceMiddleware: new InternalServiceMiddleware(env.INTERNAL_SERVICE_KEY),
    rateLimitMiddleware: new RateLimitMiddleware(!env.isTest),
  };
}

export type Dependencies = ReturnType<typeof build>;

const holder = globalThis as typeof globalThis & { __evspotWalletDependencies?: Dependencies };
/** Built on first use and kept on globalThis: Next.js may load this file once per route, and the rate-limit counts must be shared. */
export const getDependencies = (): Dependencies => (holder.__evspotWalletDependencies ??= build(getEnv()));
