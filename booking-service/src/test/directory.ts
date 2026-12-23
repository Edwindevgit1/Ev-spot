/*
 * The user service and the station service, for these tests: stand-ins that answer the same addresses from the two
 * services' own models and rules (station-service/ and user-service/) over a throwaway database. So who may be booked is
 * decided by the station service's code, and these tests make their people, cars and stations with those models.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Station } from "../../../station-service/src/models/station/station.model";
import { StationDirectory } from "../../../station-service/src/services/directory/stationDirectory";
import { plain, stationOperations } from "../../../station-service/src/services/internal/stationOperations";
import { Car } from "../../../user-service/src/models/car/car.model";
import { User } from "../../../user-service/src/models/user/user.model";
import { assertTestDatabase } from "./testDatabase";
import { accessTokenFor, userIdOf } from "./tokens";

const read = (req: IncomingMessage) =>
  new Promise<string>((done) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => done(body));
  });

const reply = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};
const answer = (res: ServerResponse, status: number, data?: unknown) => reply(res, status, { success: status < 400, message: "", ...(data ? { data } : {}) });

const isId = (v: string) => /^[a-f0-9]{24}$/.test(v);
const account = (u: any) => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  ...(u.phone ? { phone: u.phone } : {}),
  role: u.role,
  ...(u.ownerStatus ? { ownerStatus: u.ownerStatus } : {}),
  blocked: !!u.blocked,
  createdAt: u.createdAt.toISOString(),
});
const car = (c: any) => ({
  id: c._id.toString(),
  nickname: c.nickname,
  ...(c.registrationNumber ? { registrationNumber: c.registrationNumber } : {}),
  ...(c.batteryKwh !== undefined && c.batteryKwh !== null ? { batteryKwh: c.batteryKwh } : {}),
  connectorType: c.connectorType,
});

export async function startDirectory(databaseUri: string, subscriptions: { url: string; serviceKey: string }) {
  assertTestDatabase(databaseUri);
  // Each service has its own copy of mongoose, so each model has its own connection to open.
  const connections = [Station.db, User.db];
  for (const connection of connections) await connection.openUri(databaseUri);
  await Station.db.dropDatabase();
  await Promise.all([Station.init(), User.init(), Car.init()]);

  async function plans<T>(operation: string, ...args: string[]): Promise<T> {
    const res = await fetch(`${subscriptions.url}/internal/subscription/${operation}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-evspot-service-key": subscriptions.serviceKey },
      body: JSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }),
    });
    return ((await res.json()) as { result: T }).result;
  }

  /** What the station service asks about owners, asked of the same services. */
  const stations = new StationDirectory({
    isLive: (ownerId) => plans<boolean>("subscriptions.ownerHasLiveSubscription", ownerId),
    liveOwnerIds: async () => (await plans<{ ownerId: string | { $oid: string } }[]>("subscriptions.liveOwners")).map((o) => (typeof o.ownerId === "string" ? o.ownerId : o.ownerId.$oid)),
    isBlocked: async (ownerId) => !!(await User.findById(ownerId))?.blocked,
    blockedOwnerIds: async () => (await User.find({ role: "owner", blocked: true })).map((u) => u._id.toString()),
  });
  const operations = stationOperations(stations);
  const { EJSON } = Station.base.mongo.BSON;

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://directory.test");
    const [, first, second, third, fourth, fifth] = url.pathname.split("/");

    // The station service's operations.
    if (first === "internal" && second === "station") {
      const operation = operations.get(third ?? "");
      if (!operation) return answer(res, 404);
      const { count, args } = EJSON.parse(await read(req), { relaxed: true }) as { count: number; args: Record<string, unknown> };
      const result = plain(await operation(...Array.from({ length: count }, (_, i) => args[String(i)])));
      return reply(res, 200, EJSON.stringify({ ok: true, result }, { relaxed: true, ignoreUndefined: true }));
    }

    // The user service's addresses.
    if (first === "internal" && second === "users") {
      if (third && fourth === "cars") {
        const found = isId(third) && isId(fifth ?? "") ? await Car.findOne({ _id: fifth, userId: third }) : null;
        return found ? answer(res, 200, { car: car(found) }) : answer(res, 404);
      }
      if (third) {
        const found = isId(third) ? await User.findById(third) : null;
        return found ? answer(res, 200, { account: account(found) }) : answer(res, 404);
      }
      if (url.searchParams.get("role") === "owner") return answer(res, 200, { accounts: (await User.find({ role: "owner" })).map(account) });
      const ids = (url.searchParams.get("ids") ?? "").split(",").filter(isId);
      return answer(res, 200, { accounts: (await User.find({ _id: { $in: ids } })).map(account) });
    }

    // A driver's cars, which the web app adds and removes through the user service.
    if (first === "cars") {
      const userId = userIdOf(req);
      if (!userId) return answer(res, 401);
      if (req.method === "POST") {
        const made = await Car.create({ ...(JSON.parse(await read(req)) as object), userId });
        return answer(res, 201, { car: car(made) });
      }
      if (req.method === "DELETE") await Car.deleteOne({ _id: second, userId });
      return answer(res, 200);
    }
    return answer(res, 404);
  }

  const app = (req: IncomingMessage, res: ServerResponse) =>
    void handle(req, res).catch((e: unknown) => {
      console.error("The directory stand-in failed", req.url, e);
      res.destroy(e as Error);
    });
  const server: Server = createServer(app);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    app,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    User,
    Car,
    Station,
    /** Which stations can be booked, for tests that call a service of this one directly. */
    stationRepository: stations,
    /** The station service's mongoose, for tests that need another database of their own. */
    mongoose: Station.base,
    accessTokenFor,
    async stop(): Promise<void> {
      server.closeAllConnections();
      server.close();
      await Station.db.dropDatabase();
      for (const connection of connections) await connection.close();
    },
  };
}
