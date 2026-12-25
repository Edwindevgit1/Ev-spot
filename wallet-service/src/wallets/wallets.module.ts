import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { LegacyImportModule } from "../legacy-import/legacy-import.module";
import { AdminMoneyController } from "./admin-money.controller";
import { AdminWalletService } from "./admin-wallet.service";
import { RelationalWalletPersistenceModule } from "./infrastructure/persistence/relational/relational-persistence.module";
import { InternalWalletController } from "./internal-wallet.controller";
import { OwnerWalletController } from "./owner-wallet.controller";
import { WalletController } from "./wallet.controller";
import { WalletOperationsService } from "./wallet-operations.service";
import { WalletService } from "./wallet.service";

@Module({
  imports: [AuthModule, LegacyImportModule, RelationalWalletPersistenceModule],
  controllers: [WalletController, OwnerWalletController, AdminMoneyController, InternalWalletController],
  providers: [WalletService, AdminWalletService, WalletOperationsService],
  exports: [WalletService],
})
export class WalletsModule {}
