import { type Env, parseEnv } from "./config/env.ts";
import { startGateway } from "./gateway.ts";
import { createLogger } from "./utils/logger.ts";

function readEnv(): Env {
  try {
    return parseEnv(process.env);
  } catch (error) {
    // Before there is a logger: its settings are part of what is wrong.
    console.error((error as Error).message);
    process.exit(1);
  }
}

const env = readEnv();
const logger = createLogger(env);

try {
  const gateway = await startGateway(env, logger);
  logger.info({ port: env.PORT }, "EV Spot API gateway is listening");

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, async () => {
      logger.info(`${signal} received, stopping`);
      const clean = await gateway.stop();
      logger[clean ? "info" : "warn"](clean ? "Stopped" : "Stopped with requests still under way");
      process.exit(0);
    });
  }
} catch (error) {
  logger.fatal({ err: error }, "The gateway could not start");
  process.exit(1);
}
