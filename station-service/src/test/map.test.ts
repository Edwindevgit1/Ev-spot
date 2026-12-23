/* The map: which stations drivers see, routes from the routing server, and the chargers nearest a driver's car. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

// A stand-in OSRM: answers like the real one, so tests never touch the network.
const osrm = createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  const url = req.url!;
  if (url.includes("0,0;1,1")) return void res.writeHead(400).end(JSON.stringify({ code: "NoRoute" }));
  // A server that does not serve the walking profile refuses the request outright, as the public OSRM demo does.
  if (url.includes("2,2;3,3") && url.includes("/route/v1/foot/")) return void res.writeHead(400).end(JSON.stringify({ code: "InvalidService" }));
  // Walking is slower and shorter than the car on the same road.
  const [distance, duration] = url.includes("/route/v1/foot/") ? [800, 600] : [1234, 321];
  res.end(
    JSON.stringify({
      code: "Ok",
      routes: [
        {
          distance,
          duration,
          geometry: {
            coordinates: [
              [76.2, 9.9],
              [76.3, 10.0],
            ],
          },
        },
      ],
    }),
  );
});
await new Promise<void>((resolve) => osrm.listen(0, "127.0.0.1", resolve));

const { app, plans, users, signedIn, createAccount, createCar } = await setupIntegration("evspot_station_map_test", {
  OSRM_URL: `http://127.0.0.1:${(osrm.address() as AddressInfo).port}`,
});
const { Station } = await import("@/models/station/station.model");
afterAll(() => void osrm.close());

let codes = 0;
/** An approved station on the map, listed by an owner with a live plan. */
const station = async (name: string, extra: Record<string, unknown> = {}) =>
  await Station.create({
    ownerId: createAccount({ role: "owner" }).id,
    code: `EVS-${++codes}`,
    name,
    address: "Somewhere in Kerala",
    providerType: "station_owner",
    latitude: 9.93,
    longitude: 76.26,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    reviewStatus: "approved",
    ...extra,
  });

const driver = signedIn();
const BOX = "/map/stations?bbox=70,5,80,15";
const names = async (path = BOX) => ((await driver.agent.get(path)).body.data as { name: string }[]).map((s) => s.name).sort();

describe("stations in view", () => {
  it("need a session", async () => {
    expect((await request(app).get(BOX)).status).toBe(401);
  });

  it("are the approved ones in the box, without owner or review details", async () => {
    await Station.deleteMany({});
    const shown = await station("Shown");
    await station("Waiting", { reviewStatus: "pending" });
    await station("Blocked", { blocked: true });
    await station("Elsewhere", { longitude: 10 });
    const res = await driver.agent.get(BOX);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([expect.objectContaining({ id: shown.id, name: "Shown", tariffPaisePerKwh: 1000 })]);
    expect(JSON.stringify(res.body)).not.toContain(shown.ownerId.toString());
  });

  it("leave out an owner who is blocked or has no live plan", async () => {
    await Station.deleteMany({});
    await station("Live owner");
    await station("Blocked owner", { ownerId: createAccount({ role: "owner", blocked: true }).id });
    await station("Unsubscribed", { ownerId: createAccount({ role: "owner", subscribed: false }).id });
    expect(await names()).toEqual(["Live owner"]);
  });

  it("cross the date line when west is east of east", async () => {
    await Station.deleteMany({});
    await station("Fiji side", { longitude: 179 });
    await station("Samoa side", { longitude: -179 });
    await station("India");
    expect(await names("/map/stations?bbox=170,0,-170,20")).toEqual(["Fiji side", "Samoa side"]);
  });

  it("refuse a box that is not four coordinates inside the map", async () => {
    for (const bbox of ["", "1,2,3", "-200,0,10,10", "0,20,10,10", "a,b,c,d"]) {
      const res = await driver.agent.get(`/map/stations?bbox=${bbox}`);
      expect(res.status, bbox).toBe(400);
      expect(res.body.code).toBe("VALIDATION");
    }
  });

  it("use the last answer about plans while the subscription service is down", async () => {
    await Station.deleteMany({});
    await station("Remembered");
    expect(await names()).toEqual(["Remembered"]);
    plans.down = true;
    expect(await names()).toEqual(["Remembered"]);
    plans.down = false;
  });

  it("answer 503 when the user service does not", async () => {
    users.down = true;
    expect((await driver.agent.get(BOX)).status).toBe(503);
    users.down = false;
  });
});

describe("map route", () => {
  const get = (path: string) => driver.agent.get(path);

  it("needs a session", async () => {
    expect((await request(app).get("/map/route?from=9.9,76.2&to=10,76.3")).status).toBe(401);
  });

  it("returns the path as lat,lng with distance and duration", async () => {
    const r = await get("/map/route?from=9.9,76.2&to=10,76.3");
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({
      path: [
        [9.9, 76.2],
        [10.0, 76.3],
      ],
      distanceMeters: 1234,
      durationSeconds: 321,
    });
  });

  it("starts and ends the path on the picked points, even when OSRM snapped them to a road", async () => {
    const r = await get("/map/route?from=9.95,76.25&to=10.01,76.31");
    expect(r.body.data.path).toEqual([
      [9.95, 76.25],
      [9.9, 76.2],
      [10.0, 76.3],
      [10.01, 76.31],
    ]);
  });

  it("rejects missing, malformed and out-of-range coordinates", async () => {
    for (const path of ["/map/route", "/map/route?from=abc&to=1,1", "/map/route?from=91,0&to=1,1"]) expect((await get(path)).status, path).toBe(400);
  });

  it("answers 404 NO_ROUTE when OSRM finds no route", async () => {
    const r = await get("/map/route?from=0,0&to=1,1");
    expect([r.status, r.body.code]).toEqual([404, "NO_ROUTE"]);
  });

  it("plans a walk on the foot profile when asked, drives otherwise, and refuses any other mode", async () => {
    expect((await get("/map/route?from=9.9,76.2&to=10,76.3&mode=walking")).body.data).toMatchObject({ distanceMeters: 800, durationSeconds: 600 });
    expect((await get("/map/route?from=9.9,76.2&to=10,76.3")).body.data.durationSeconds).toBe(321);
    expect((await get("/map/route?from=9.9,76.2&to=10,76.3&mode=cycling")).status).toBe(400);
  });

  it("answers 502 ROUTING_UNAVAILABLE when the routing server does not serve the mode", async () => {
    const r = await get("/map/route?from=2,2&to=3,3&mode=walking");
    expect([r.status, r.body.code]).toEqual([502, "ROUTING_UNAVAILABLE"]);
  });
});

describe("chargers near a driver, for one of their cars", () => {
  const HERE = "lat=9.93&lng=76.26";

  it("are the nearest with the car's connector, with the distance and the power", async () => {
    await Station.deleteMany({});
    await station("Near", {
      connectors: [
        { type: "CCS2", powerKw: 30 },
        { type: "CCS2", powerKw: 50 },
      ],
    });
    await station("Far", { latitude: 10.93, connectors: [{ type: "CCS2" }] });
    await station("Other plug", { connectors: [{ type: "Type 2" }] });
    const car = createCar(driver.account.id);
    const res = await driver.agent.get(`/cars/${car.id}/nearby-stations?${HERE}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ limit: 20, truncated: false });
    expect(res.body.data.stations.map((s: { station: { name: string } }) => s.station.name)).toEqual(["Near", "Far"]);
    expect(res.body.data.stations[0]).toMatchObject({ distanceKm: 0, connectorPowerKw: 50 });
    expect(res.body.data.stations[1].distanceKm).toBeGreaterThan(100);
    expect(res.body.data.stations[1]).not.toHaveProperty("connectorPowerKw");
  });

  it("says when there were more than the nearest returned", async () => {
    await Station.deleteMany({});
    for (let i = 0; i < 21; i++) await station(`Station ${i}`, { latitude: 9.93 + i / 100 });
    const car = createCar(driver.account.id);
    const res = await driver.agent.get(`/cars/${car.id}/nearby-stations?${HERE}`);
    expect(res.body.data).toMatchObject({ truncated: true });
    expect(res.body.data.stations).toHaveLength(20);
  });

  it("are only for the driver's own car", async () => {
    const car = createCar(signedIn().account.id);
    const res = await driver.agent.get(`/cars/${car.id}/nearby-stations?${HERE}`);
    expect([res.status, res.body.message]).toEqual([404, "Car not found."]);
    expect((await signedIn({ role: "owner" }).agent.get(`/cars/${car.id}/nearby-stations?${HERE}`)).status).toBe(403);
  });

  it("need the driver's location", async () => {
    const car = createCar(driver.account.id);
    const res = await driver.agent.get(`/cars/${car.id}/nearby-stations?lat=200&lng=76`);
    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual({ lat: "We need your location to find chargers near you." });
  });
});
