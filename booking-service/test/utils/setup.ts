/* Runs before every test file: a safe test environment, and no way to reach a real database. */
import "reflect-metadata";

process.env.APP_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.LOG_LEVEL ??= "silent";
// The wallet service, which runs beside this one, then takes test top-ups.
process.env.PAYMENTS_SIMULATED = "true";
// Nothing listens here, so notices stay in the outbox, where the tests read them, and none reaches a developer's own service.
process.env.NOTIFICATION_SERVICE_URL ??= "http://127.0.0.1:1";
// The tests run the sweeps themselves.
process.env.SWEEP_INTERVAL_MS ??= "0";
process.env.NOTIFICATION_RELAY_INTERVAL_MS ??= "0";
