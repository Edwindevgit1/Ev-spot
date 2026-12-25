import { Module } from "@nestjs/common";
import { AccountNoticesModule } from "../account-notices/account-notices.module";
import { AuthModule } from "../auth/auth.module";
import { ClientsModule } from "../clients/clients.module";
import { AccountsService } from "./accounts.service";
import { AdminAccountsService } from "./admin-accounts.service";
import { AdminAdminsController } from "./admin-admins.controller";
import { AdminOwnersController } from "./admin-owners.controller";
import { AdminUsersController } from "./admin-users.controller";
import { DocumentUserPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";
import { InternalUsersController } from "./internal-users.controller";
import { ProfileController } from "./profile.controller";
import { ProfileService } from "./profile.service";

@Module({
  imports: [AccountNoticesModule, AuthModule, ClientsModule, DocumentUserPersistenceModule],
  controllers: [ProfileController, AdminUsersController, AdminOwnersController, AdminAdminsController, InternalUsersController],
  providers: [ProfileService, AccountsService, AdminAccountsService],
  exports: [AccountsService],
})
export class UsersModule {}
