/** The settings the tests read. */
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../src/config/config.type";
import { running } from "./running";

const setting = () => running<ConfigService<AllConfigType, true>>(ConfigService);

export const env = {
  NODE_ENV: "test",
  get DATABASE_URL() {
    return process.env.DATABASE_URL!;
  },
  get JWT_ACCESS_SECRET() {
    return process.env.JWT_ACCESS_SECRET!;
  },
  get agentServiceKey() {
    return setting().get("agent.serviceKey", { infer: true });
  },
  /** What the services show each other. */
  get internalServiceKey() {
    return setting().get("clients.internalServiceKey", { infer: true });
  },
};
