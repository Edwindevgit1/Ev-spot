import type { AuthConfig } from "../auth/config/auth-config.type";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import type { DatabaseConfig } from "../database/config/database-config.type";
import type { LegacyConfig } from "../legacy-import/config/legacy-config.type";
import type { NoticesConfig } from "../notices/config/notices-config.type";
import type { NotificationsConfig } from "../notifications/config/notifications-config.type";
import type { PaymentsConfig } from "../payments/config/payments-config.type";
import type { TopUpsConfig } from "../top-ups/config/top-ups-config.type";
import type { AppConfig } from "./app-config.type";

export type AllConfigType = {
  app: AppConfig;
  auth: AuthConfig;
  clients: ClientsConfig;
  database: DatabaseConfig;
  legacy: LegacyConfig;
  notices: NoticesConfig;
  notifications: NotificationsConfig;
  payments: PaymentsConfig;
  topUps: TopUpsConfig;
};
