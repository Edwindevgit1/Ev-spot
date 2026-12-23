/*
 * Runs before every test file (unit and integration). Gives each a safe environment, and stops any test from reaching a
 * real database.
 */
process.env.APP_ENV = "test";
// The EV Spot server, which the integration tests run beside this service, reads these.
Object.assign(process.env, { NODE_ENV: "test" });
process.env.PAYMENTS_SIMULATED = "true";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.BCRYPT_SALT_ROUNDS ??= "4";
process.env.LOG_LEVEL ??= "silent";
// Nothing listens here, so notices stay in the outbox, where the tests read them.
process.env.NOTIFICATION_SERVICE_URL ??= "http://127.0.0.1:1";
