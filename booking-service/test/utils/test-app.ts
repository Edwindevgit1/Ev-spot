import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModuleBuilder } from "@nestjs/testing";
import type { AppConfig } from "../../src/config/app-config.type";
import { getCollectionToken } from "../../src/database/collections.module";
import { Booking, BookingMeta, BookingRequest, NotificationOutbox, WalkIn } from "./booking-models";
import { setRunningApp } from "./running";
import { assertTestPostgres } from "./test-postgres";

/** The app as main.ts starts it, listening on a free port. Reads the environment now, so set that first. */
export async function startTestApp(change: (module: TestingModuleBuilder) => TestingModuleBuilder = (m) => m): Promise<NestExpressApplication> {
  assertTestPostgres(process.env.DATABASE_URL, { allowRemote: process.env.ALLOW_REMOTE_TEST_DB === "1" });
  const { AppModule } = await import("../../src/app.module");
  const { APP_OPTIONS, configureApp } = await import("../../src/app.setup");
  const { AppLogger } = await import("../../src/logger/app-logger");
  const { default: appConfig } = await import("../../src/config/app.config");
  const { HousekeepingService } = await import("../../src/housekeeping/housekeeping.service");

  // No timers: a test runs a sweep or the clean-up itself, when it wants one.
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(HousekeepingService)
    .useValue({});
  for (const table of [Booking, BookingRequest, WalkIn, NotificationOutbox, BookingMeta]) builder = builder.overrideProvider(getCollectionToken(table.spec)).useValue(table);
  const testingModule = await change(builder).compile();
  const app = testingModule.createNestApplication<NestExpressApplication>({ ...APP_OPTIONS, logger: new AppLogger(appConfig() as AppConfig) });
  setRunningApp(app);
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  return app;
}
