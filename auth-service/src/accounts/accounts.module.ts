import { Module } from "@nestjs/common";
import { ClientsModule } from "../clients/clients.module";
import { AccountsService } from "./accounts.service";
import { DocumentCredentialsPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";

@Module({
  imports: [ClientsModule, DocumentCredentialsPersistenceModule],
  providers: [AccountsService],
  exports: [AccountsService],
})
export class AccountsModule {}
