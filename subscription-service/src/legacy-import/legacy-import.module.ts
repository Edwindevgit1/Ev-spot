import { Module } from "@nestjs/common";
import { ClientsModule } from "../clients/clients.module";
import { RelationalSubscriptionPersistenceModule } from "../subscriptions/infrastructure/persistence/relational/relational-persistence.module";
import { ImportGateService } from "./import-gate.service";

@Module({
  imports: [ClientsModule, RelationalSubscriptionPersistenceModule],
  providers: [ImportGateService],
  exports: [ImportGateService],
})
export class LegacyImportModule {}
