import { Module } from "@nestjs/common";
import { WalletRepository } from "../wallet.repository";
import { WalletMetaRepository } from "../wallet-meta.repository";
import { WalletRecordsRepository } from "../wallet-records.repository";
import { WalletRelationalRepository } from "./repositories/wallet.repository";
import { WalletMetaRelationalRepository } from "./repositories/wallet-meta.repository";
import { WalletRecordsRelationalRepository } from "./repositories/wallet-records.repository";

@Module({
  providers: [
    { provide: WalletRepository, useClass: WalletRelationalRepository },
    { provide: WalletMetaRepository, useClass: WalletMetaRelationalRepository },
    { provide: WalletRecordsRepository, useClass: WalletRecordsRelationalRepository },
  ],
  exports: [WalletRepository, WalletMetaRepository, WalletRecordsRepository],
})
export class RelationalWalletPersistenceModule {}
