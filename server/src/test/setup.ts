/*
 * Runs before every server test file (unit and integration).
 * Gives each file a safe test environment, and stops any test from reaching a real database.
 */
import mongoose from "mongoose";
import { assertTestDatabase } from "./testDatabase.js";

process.env.NODE_ENV = "test";
// Tests move pretend money. A test of the switched-off behaviour sets this itself.
process.env.PAYMENTS_SIMULATED = "true";
// A fixed, test-only secret. Real secrets come from .env, which tests never need.
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
// Integration tests hash many passwords; the lowest bcrypt cost keeps them fast. Production uses the configured cost.
process.env.BCRYPT_SALT_ROUNDS ??= "4";
process.env.LOG_LEVEL ??= "silent";

// Every connection a test opens is checked first: only a local database named *_test, because tests drop it.
const connect = mongoose.connect.bind(mongoose);
mongoose.connect = ((uri: string, options?: mongoose.ConnectOptions) => {
  assertTestDatabase(uri, { allowRemote: process.env.ALLOW_REMOTE_TEST_DB === "1" });
  return connect(uri, options);
}) as typeof mongoose.connect;
// Nothing listens here, so notices stay in the outbox, where the tests read them. A test that wants delivery starts its own.
process.env.NOTIFICATION_SERVICE_URL ??= "http://127.0.0.1:1";
