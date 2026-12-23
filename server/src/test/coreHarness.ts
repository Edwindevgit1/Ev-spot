/*
 * This server, for the booking service's integration tests: its real app over its own throwaway database, so those tests
 * run the two services as they run in production. Tests only, and no test library here: the caller brings its own.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { assertTestDatabase } from "./testDatabase.js";

export { mongoose };

export async function startCore(databaseUri: string) {
  assertTestDatabase(databaseUri);
  const { default: App } = await import("../app.js");
  const { stationRepository } = await import("../shared/config/dependencies.js");
  const { User } = await import("../modules/auth/models/user/user.model.js");
  const app = new App().app;
  await mongoose.connect(databaseUri);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  const server: Server = createServer(app);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    app,
    mongoose,
    User,
    stationRepository,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    async stop(): Promise<void> {
      server.closeAllConnections();
      server.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}
