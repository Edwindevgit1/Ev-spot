import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModuleBuilder } from "@nestjs/testing";
import type { AppConfig } from "../../src/config/app-config.type";
import { DatabaseService } from "../../src/database/database.service";
import { NotificationRelayService } from "../../src/notifications/notification-relay.service";
import { assertTestPostgres } from "./test-postgres";

let current: DatabaseService | undefined;

/** The database of the app that this test file started. */
export function database(): DatabaseService {
  if (!current) throw new Error("No test app is running.");
  return current;
}

/** From now on the test models read and write this one. */
export const useDatabase = (database: DatabaseService): void => void (current = database);

/** The app as main.ts starts it, listening on a free port, but with no timer that sends notices again. Reads the environment now, so set that first. */
export async function startTestApp(change: (module: TestingModuleBuilder) => TestingModuleBuilder = (m) => m): Promise<NestExpressApplication> {
  assertTestPostgres(process.env.DATABASE_URL, { allowRemote: process.env.ALLOW_REMOTE_TEST_DB === "1" });
  const { AppModule } = await import("../../src/app.module");
  const { APP_OPTIONS, configureApp } = await import("../../src/app.setup");
  const { AppLogger } = await import("../../src/logger/app-logger");
  const { default: appConfig } = await import("../../src/config/app.config");
  const testingModule = await change(
    Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NotificationRelayService)
      .useValue({}),
  ).compile();
  const app = testingModule.createNestApplication<NestExpressApplication>({ ...APP_OPTIONS, logger: new AppLogger(appConfig() as AppConfig) });
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  current = app.get(DatabaseService);
  return app;
}
