/* Runs before every test file: a safe test environment, and no way to reach a real database. */
import "reflect-metadata";

process.env.APP_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.LOG_LEVEL ??= "silent";
// Nothing listens here, so notices stay in the outbox, where the tests read them.
process.env.NOTIFICATION_SERVICE_URL ??= "http://127.0.0.1:1";
