import type { AuthConfig } from "../auth/config/auth-config.type";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import type { DatabaseConfig } from "../database/config/database-config.type";
import type { MailConfig } from "../mail/config/mail-config.type";
import type { NoticesConfig } from "../notices/config/notices-config.type";
import type { AppConfig } from "./app-config.type";

export type AllConfigType = {
  app: AppConfig;
  auth: AuthConfig;
  clients: ClientsConfig;
  database: DatabaseConfig;
  mail: MailConfig;
  notices: NoticesConfig;
};
