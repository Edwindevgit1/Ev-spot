import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { APP_OPTIONS, configureApp, setupDocs } from "./app.setup";
import type { AppConfig } from "./config/app-config.type";
import appConfig from "./config/app.config";
import type { AllConfigType } from "./config/config.type";
import { AppLogger } from "./logger/app-logger";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { ...APP_OPTIONS, logger: new AppLogger(appConfig() as AppConfig) });
  configureApp(app);
  // On SIGTERM: finish what is being answered, close the database and RabbitMQ, then exit. As process 1 of a container, only exit() ends it.
  app.enableShutdownHooks([], { useProcessExit: true });
  const { environment, port, keepAliveTimeout } = app.get(ConfigService<AllConfigType>).getOrThrow("app", { infer: true });
  if (environment !== "production") setupDocs(app);

  const server = await app.listen(port);
  if (keepAliveTimeout !== undefined) server.keepAliveTimeout = keepAliveTimeout;
}

// Fail fast: a service with a bad environment, or without its database or indexes, must not take traffic.
bootstrap().catch((e: unknown) => {
  // The logger needs the environment too, so this does without it.
  console.error((e as Error).message);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 200);
});
