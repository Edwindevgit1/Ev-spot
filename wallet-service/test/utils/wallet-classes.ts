/*
 * The wallet's repository and service, for the booking service's tests: they make their own beside the running service's
 * (a second worker), and break single steps of both through the prototypes. Made without Nest, over the same test database.
 */
import { ConfigService } from "@nestjs/config";
import type { WalletRepository as WalletRepositoryPort } from "../../src/wallets/infrastructure/persistence/wallet.repository";
import { WalletRelationalRepository } from "../../src/wallets/infrastructure/persistence/relational/repositories/wallet.repository";
import { WalletService as RealWalletService } from "../../src/wallets/wallet.service";
import { database } from "./test-app";

type Made<Instance, Args extends unknown[]> = { new (...args: Args): Instance; prototype: Instance };

export const WalletRepository = new Proxy(WalletRelationalRepository, { construct: () => new WalletRelationalRepository(database()) }) as unknown as Made<WalletRelationalRepository, []>;

export const WalletService = new Proxy(RealWalletService, {
  construct: (_target, [repository, testTopUps]: [WalletRepositoryPort, boolean]) => new RealWalletService(repository, new ConfigService({ wallets: { testTopUps } })),
}) as unknown as Made<RealWalletService, [repository: WalletRepositoryPort, testTopUps: boolean]>;
