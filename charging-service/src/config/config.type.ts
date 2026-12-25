import type { AuthConfig } from "../auth/config/auth-config.type";
import type { ChargingConfig } from "../charging/config/charging-config.type";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import type { DatabaseConfig } from "../database/config/database-config.type";
import type { AppConfig } from "./app-config.type";

export type AllConfigType = {
  app: AppConfig;
  auth: AuthConfig;
  charging: ChargingConfig;
  clients: ClientsConfig;
  database: DatabaseConfig;
};
