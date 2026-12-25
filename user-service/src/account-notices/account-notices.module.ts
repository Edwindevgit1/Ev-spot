import { Module } from "@nestjs/common";
import { ClientsModule } from "../clients/clients.module";
import { DocumentUserPersistenceModule } from "../users/infrastructure/persistence/document/document-persistence.module";
import { AccountNoticesRetryService } from "./account-notices-retry.service";
import { AccountNoticesService } from "./account-notices.service";

@Module({
  imports: [ClientsModule, DocumentUserPersistenceModule],
  providers: [AccountNoticesService, AccountNoticesRetryService],
  exports: [AccountNoticesService],
})
export class AccountNoticesModule {}
