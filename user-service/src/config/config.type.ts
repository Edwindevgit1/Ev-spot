import type { AccountNoticesConfig } from "../account-notices/config/account-notices-config.type";
import type { AuthConfig } from "../auth/config/auth-config.type";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import type { DatabaseConfig } from "../database/config/database-config.type";
import type { NoticesConfig } from "../notices/config/notices-config.type";
import type { AppConfig } from "./app-config.type";

export type AllConfigType = {
  accountNotices: AccountNoticesConfig;
  app: AppConfig;
  auth: AuthConfig;
  clients: ClientsConfig;
  database: DatabaseConfig;
  notices: NoticesConfig;
};
