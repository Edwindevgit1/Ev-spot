/* Runs before every test file: a safe test environment, and no way to reach a real database. */
import "reflect-metadata";

process.env.APP_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.LOG_LEVEL ??= "silent";
// Nothing listens here. A test that wants the booking service to answer starts its own (see integration.ts).
process.env.BOOKING_SERVICE_URL ??= "http://127.0.0.1:1";
