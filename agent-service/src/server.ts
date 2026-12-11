import "dotenv/config";
import { createServer } from "node:http";
import { buildApp, database, llmProvider } from "./shared/config/dependencies.js";
import { env } from "./shared/config/env.js";
import { ensureAgentIndexes } from "./modules/conversation/models/index.js";
import { Logger } from "./shared/utils/logger.js";

async function start(): Promise<void> {
  // Connect first: a service that cannot reach its own database should not accept traffic.
  await database.connect();
  // The unique and TTL indexes must exist before the first turn: they make duplicate sends and answers impossible.
  await ensureAgentIndexes();

  const server = createServer(buildApp());
  server.listen(env.PORT, () => {
    Logger.info(`listening on http://localhost:${env.PORT} (${env.NODE_ENV})`, { evspotApi: env.EVSPOT_API_URL, llm: `${llmProvider.provider} ${llmProvider.model}` });
  });

  // The model is not needed to start. Without it the service runs, /ready reports it, and chat answers "unavailable".
  void llmProvider.health(env.READINESS_TIMEOUT_MS).then((h) => {
    if (!h.reachable) Logger.warn(`${llmProvider.provider} is not reachable. The assistant will be unavailable until it is.`);
    else if (!h.modelAvailable) Logger.warn(`Model ${h.model} is not installed. Run: ollama pull ${h.model}`);
  });

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    Logger.info(`${signal} received, shutting down`);
    server.close(() => {
      void database.disconnect().finally(() => process.exit(0));
    });
    // Do not hang on keep-alive connections.
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((e) => {
  Logger.error("Failed to start", e);
  process.exit(1);
});
