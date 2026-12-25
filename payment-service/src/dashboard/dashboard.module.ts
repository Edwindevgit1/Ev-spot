import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ClientsModule } from "../clients/clients.module";
import { LegacyImportModule } from "../legacy-import/legacy-import.module";
import { DocumentPaymentPersistenceModule } from "../payments/infrastructure/persistence/document/document-persistence.module";
import { AdminDashboardController } from "./admin-dashboard.controller";
import { AdminDashboardService } from "./admin-dashboard.service";

@Module({
  imports: [AuthModule, ClientsModule, LegacyImportModule, DocumentPaymentPersistenceModule],
  controllers: [AdminDashboardController],
  providers: [AdminDashboardService],
})
export class DashboardModule {}
