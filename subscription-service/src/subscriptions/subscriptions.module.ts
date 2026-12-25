import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ClientsModule } from "../clients/clients.module";
import { LegacyImportModule } from "../legacy-import/legacy-import.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { AdminSubscriptionController } from "./admin-subscription.controller";
import { RelationalSubscriptionPersistenceModule } from "./infrastructure/persistence/relational/relational-persistence.module";
import { InternalSubscriptionController } from "./internal-subscription.controller";
import { OwnerAccessService } from "./owner-access.service";
import { OwnerDirectoryService } from "./owner-directory.service";
import { OwnerSubscriptionController } from "./owner-subscription.controller";
import { PlanPaymentsService } from "./plan-payments.service";
import { SubscriptionOperationsService } from "./subscription-operations.service";
import { SubscriptionService } from "./subscription.service";

@Module({
  imports: [AuthModule, ClientsModule, LegacyImportModule, NotificationsModule, RelationalSubscriptionPersistenceModule],
  controllers: [OwnerSubscriptionController, AdminSubscriptionController, InternalSubscriptionController],
  providers: [SubscriptionService, PlanPaymentsService, OwnerAccessService, OwnerDirectoryService, SubscriptionOperationsService],
})
export class SubscriptionsModule {}
