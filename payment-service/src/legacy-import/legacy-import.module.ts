import { Module } from "@nestjs/common";
import { DocumentPaymentPersistenceModule } from "../payments/infrastructure/persistence/document/document-persistence.module";
import { ImportGateService } from "./import-gate.service";

@Module({
  imports: [DocumentPaymentPersistenceModule],
  providers: [ImportGateService],
  exports: [ImportGateService],
})
export class LegacyImportModule {}
