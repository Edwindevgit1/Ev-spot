import { Module } from "@nestjs/common";
import { RelationalWalletPersistenceModule } from "../wallets/infrastructure/persistence/relational/relational-persistence.module";
import { ImportGateService } from "./import-gate.service";

@Module({
  imports: [RelationalWalletPersistenceModule],
  providers: [ImportGateService],
  exports: [ImportGateService],
})
export class LegacyImportModule {}
