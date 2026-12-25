import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModuleBuilder } from "@nestjs/testing";
import type { AppConfig } from "../../src/config/app-config.type";
import { NotificationRelayService } from "../../src/notifications/notification-relay.service";
import { WalletPlanSweepService } from "../../src/payments/wallet-plan-sweep.service";
import { TopUpSweepService } from "../../src/top-ups/top-up-sweep.service";
import { assertTestDatabase } from "./test-database";

/**
 * The app as main.ts starts it, listening on a free port, but without its timers: a test says itself when a sweep runs.
 * Reads the environment now, so set that first.
 */
export async function startTestApp(change: (module: TestingModuleBuilder) => TestingModuleBuilder = (m) => m): Promise<NestExpressApplication> {
  assertTestDatabase(process.env.MONGODB_URI, { allowRemote: process.env.ALLOW_REMOTE_TEST_DB === "1" });
  const { AppModule } = await import("../../src/app.module");
  const { APP_OPTIONS, configureApp } = await import("../../src/app.setup");
  const { AppLogger } = await import("../../src/logger/app-logger");
  const { default: appConfig } = await import("../../src/config/app.config");
  const testingModule = await change(
    Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(WalletPlanSweepService)
      .useValue({})
      .overrideProvider(TopUpSweepService)
      .useValue({})
      .overrideProvider(NotificationRelayService)
      .useValue({}),
  ).compile();
  const app = testingModule.createNestApplication<NestExpressApplication>({ ...APP_OPTIONS, logger: new AppLogger(appConfig() as AppConfig) });
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  return app;
}
