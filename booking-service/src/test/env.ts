/** The settings the tests read, under the names they had on the server. */
import { getEnv } from "../config/env";

export const env = {
  NODE_ENV: "test",
  get DATABASE_URL() {
    return process.env.DATABASE_URL!;
  },
  get JWT_ACCESS_SECRET() {
    return process.env.JWT_ACCESS_SECRET!;
  },
  get agentServiceKey() {
    return getEnv().AGENT_SERVICE_KEY;
  },
};
