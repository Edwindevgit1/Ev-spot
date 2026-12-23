/* Runs before every test file: a safe test environment, and no way to reach a real database. */
import mongoose from "mongoose";
import { assertTestDatabase } from "./testDatabase";

process.env.APP_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
// Tests hash many passwords; the lowest bcrypt cost keeps them fast. Production uses the configured cost.
process.env.BCRYPT_SALT_ROUNDS ??= "4";
process.env.LOG_LEVEL ??= "silent";
// Nothing listens here. A test that wants the notification service to answer starts its own (see integration.ts).
process.env.NOTIFICATION_SERVICE_URL ??= "http://127.0.0.1:1";

// Every connection a test opens is checked first: only a local database named *_test, because tests drop it.
const connect = mongoose.connect.bind(mongoose);
mongoose.connect = ((uri: string, options?: mongoose.ConnectOptions) => {
  assertTestDatabase(uri, { allowRemote: process.env.ALLOW_REMOTE_TEST_DB === "1" });
  return connect(uri, options);
}) as typeof mongoose.connect;
