/*
 * Runs before every test file (unit and integration). Gives each file a safe test environment, and stops any test from
 * reaching a real database: only a local database named evspot_agent_*_test can be opened.
 *
 * The environment is set before anything else is loaded: static imports are hoisted, and src/shared/config/env.ts reads
 * process.env once, when it is first imported. So every module here is imported dynamically, after the assignments.
 */
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL ??= "silent";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_agent_test";

const { default: mongoose } = await import("mongoose");
const { assertTestDatabase } = await import("./testDatabase.js");

const connect = mongoose.connect.bind(mongoose);
mongoose.connect = ((uri: string, options?: import("mongoose").ConnectOptions) => {
  assertTestDatabase(uri);
  return connect(uri, options);
}) as typeof mongoose.connect;
