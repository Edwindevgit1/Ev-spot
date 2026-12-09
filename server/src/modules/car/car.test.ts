/*
 * Integration tests for a driver's cars and the "nearest chargers for this car" search: the real app over HTTP
 * (Supertest) against a throwaway MongoDB.
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, signedIn } = await setupIntegration("evspot_car_test");
const { Car } = await import("./models/car.model.js");
const { Station } = await import("../station/models/station.model.js");

const nexon = { nickname: "Nexon EV", registrationNumber: "kl-07-ab-1234", batteryKwh: 40.5, connectorType: "CCS2" };

describe("cars: who may use them", () => {
  it("needs a session", async () => {
    const res = await request(app).get("/cars");
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ success: false, code: "UNAUTHENTICATED" });
  });

  it("is for drivers only: owners and admins are refused", async () => {
    const { agent: owner } = await signedIn({ role: "owner" });
    expect((await owner.get("/cars")).status).toBe(403);
    expect((await owner.post("/cars").send(nexon)).status).toBe(403);

    const { agent: admin } = await signedIn({ role: "admin" });
    expect((await admin.get("/cars")).status).toBe(403);
  });
});

describe("cars: add, list, edit, remove", () => {
  it("adds a car, normalises the registration, and saves it to the database", async () => {
    const { account, agent } = await signedIn();

    const res = await agent.post("/cars").send(nexon);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ success: true, data: { car: { nickname: "Nexon EV", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" } } });
    const saved = await Car.findById(res.body.data.car.id);
    expect(saved?.userId.toString()).toBe(account.id);
    expect(saved?.registrationNumber).toBe("KL-07-AB-1234");
  });

  it("lists only the signed-in driver's cars", async () => {
    const { agent: asha } = await signedIn();
    const { agent: ravi } = await signedIn();
    await asha.post("/cars").send(nexon).expect(201);
    await ravi
      .post("/cars")
      .send({ ...nexon, nickname: "Ravi's Kona", registrationNumber: "KL-01-ZZ-9999" })
      .expect(201);

    const list = await asha.get("/cars").expect(200);
    expect(list.body.data.cars.map((c: { nickname: string }) => c.nickname)).toEqual(["Nexon EV"]);
  });

  it("edits only the fields sent", async () => {
    const { agent } = await signedIn();
    const { body } = await agent.post("/cars").send(nexon).expect(201);

    const res = await agent.patch(`/cars/${body.data.car.id}`).send({ batteryKwh: 45 });

    expect(res.status).toBe(200);
    expect(res.body.data.car).toMatchObject({ nickname: "Nexon EV", batteryKwh: 45, connectorType: "CCS2" });
    expect((await Car.findById(body.data.car.id))?.batteryKwh).toBe(45);
  });

  it("removes a car", async () => {
    const { agent } = await signedIn();
    const { body } = await agent.post("/cars").send(nexon).expect(201);

    await agent.delete(`/cars/${body.data.car.id}`).expect(200);

    expect(await Car.findById(body.data.car.id)).toBeNull();
    expect((await agent.get("/cars")).body.data.cars).toEqual([]);
  });

  it("answers 404 when a driver tries to read, edit or remove another driver's car, and changes nothing", async () => {
    const { agent: asha } = await signedIn();
    const { agent: ravi } = await signedIn();
    const { body } = await asha.post("/cars").send(nexon).expect(201);
    const carId = body.data.car.id;

    expect((await ravi.patch(`/cars/${carId}`).send({ nickname: "Mine now" })).status).toBe(404);
    expect((await ravi.delete(`/cars/${carId}`)).status).toBe(404);
    expect((await ravi.get(`/cars/${carId}/nearby-stations?lat=9.93&lng=76.26`)).status).toBe(404);
    expect((await Car.findById(carId))?.nickname).toBe("Nexon EV");
  });

  it("answers 404 for a malformed id instead of crashing", async () => {
    const { agent } = await signedIn();
    expect((await agent.patch("/cars/not-an-id").send({ nickname: "x" })).status).toBe(404);
  });

  it.each([
    ["no nickname", { nickname: "" }, "nickname"],
    ["an unknown connector", { connectorType: "USB-C" }, "connectorType"],
    ["a battery of 0 kWh", { batteryKwh: 0 }, "batteryKwh"],
    ["a battery of 301 kWh", { batteryKwh: 301 }, "batteryKwh"],
    ["a malformed registration", { registrationNumber: "!!" }, "registrationNumber"],
  ])("rejects %s with a message for that field", async (_label, change, field) => {
    const { agent } = await signedIn();
    const res = await agent.post("/cars").send({ ...nexon, ...change });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION");
    expect(res.body.errors).toHaveProperty(field);
  });

  it("refuses unknown fields, such as another user's id", async () => {
    const { agent } = await signedIn();
    const res = await agent.post("/cars").send({ ...nexon, userId: "64b7f0c2a1b2c3d4e5f6a7b8" });
    expect(res.status).toBe(400);
  });

  it("allows at most 10 cars per driver", async () => {
    const { agent } = await signedIn();
    for (let i = 0; i < 10; i++)
      await agent
        .post("/cars")
        .send({ ...nexon, registrationNumber: `KL-07-AB-${1000 + i}` })
        .expect(201);
    const eleventh = await agent.post("/cars").send({ ...nexon, registrationNumber: "KL-07-AB-2000" });
    expect(eleventh.status).toBe(400);
    expect(await Car.countDocuments({ registrationNumber: "KL-07-AB-2000" })).toBe(0);
  });
});

describe("cars: nearest chargers that fit the car", () => {
  it("returns only approved, unblocked stations with the car's connector, nearest first, without owner details", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const base = { ownerId: owner.id, address: "Somewhere in Kerala", providerType: "station_owner" as const };
    let n = 9000;
    const station = (name: string, lat: number, lng: number, extra: object = {}) =>
      Station.create({ ...base, code: `EVS-${++n}`, name, latitude: lat, longitude: lng, connectors: [{ type: "CCS2", powerKw: 60 }], reviewStatus: "approved", ...extra });
    await station("Far CCS2", 10.5, 76.3);
    await station("Near CCS2", 9.94, 76.27);
    await station("Pending CCS2", 9.935, 76.265, { reviewStatus: "pending" });
    await station("Blocked CCS2", 9.932, 76.266, { blocked: true });
    await station("Near Type 2", 9.931, 76.267, { connectors: [{ type: "Type 2", powerKw: 22 }] });

    const { agent } = await signedIn();
    const { body } = await agent.post("/cars").send(nexon).expect(201);

    const res = await agent.get(`/cars/${body.data.car.id}/nearby-stations`).query({ lat: 9.9312, lng: 76.2673 });

    expect(res.status).toBe(200);
    const found = res.body.data.stations as { station: { name: string }; distanceKm: number; connectorPowerKw?: number }[];
    expect(found.map((f) => f.station.name)).toEqual(["Near CCS2", "Far CCS2"]);
    expect(found[0]!.distanceKm).toBeLessThan(found[1]!.distanceKm);
    expect(found[0]!.connectorPowerKw).toBe(60);
    expect(JSON.stringify(res.body)).not.toContain(owner.id);
  });

  it("rejects a location off the map", async () => {
    const { agent } = await signedIn();
    const { body } = await agent.post("/cars").send(nexon).expect(201);
    expect((await agent.get(`/cars/${body.data.car.id}/nearby-stations`).query({ lat: 91, lng: 76 })).status).toBe(400);
    expect((await agent.get(`/cars/${body.data.car.id}/nearby-stations`).query({ lat: "here", lng: 76 })).status).toBe(400);
  });
});
