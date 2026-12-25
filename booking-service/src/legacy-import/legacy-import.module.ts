import { Module } from "@nestjs/common";
import { ImportGateService } from "./import-gate.service";
import { RelationalLegacyImportPersistenceModule } from "./infrastructure/persistence/relational/relational-persistence.module";

@Module({
  imports: [RelationalLegacyImportPersistenceModule],
  providers: [ImportGateService],
  exports: [ImportGateService],
})
export class LegacyImportModule {}
