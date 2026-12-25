import type { AuthConfig } from "../auth/config/auth-config.type";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import type { DatabaseConfig } from "../database/config/database-config.type";
import type { LegacyConfig } from "../legacy-import/config/legacy-config.type";
import type { WalletsConfig } from "../wallets/config/wallets-config.type";
import type { AppConfig } from "./app-config.type";

export type AllConfigType = {
  app: AppConfig;
  auth: AuthConfig;
  clients: ClientsConfig;
  database: DatabaseConfig;
  legacy: LegacyConfig;
  wallets: WalletsConfig;
};
