/** The settings the tests read, under the names they had on the server. */
import { getEnv } from "../config/env";

export const env = {
  NODE_ENV: "test",
  get MONGODB_URI() {
    return process.env.MONGODB_URI!;
  },
  get JWT_ACCESS_SECRET() {
    return process.env.JWT_ACCESS_SECRET!;
  },
  get agentServiceKey() {
    return getEnv().AGENT_SERVICE_KEY;
  },
};
