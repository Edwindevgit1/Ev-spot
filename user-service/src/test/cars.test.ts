/* A driver's cars: the driver's own routes, the admin's view, what other services read, and the one-time import. */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { app, env, signedIn, createAccount } = await setupIntegration("evspot_user_car_test");
const { Car } = await import("@/models/car/car.model");
const { importFromServer } = await import("@/services/migration/importFromServer");

const car = { nickname: "Fortuner", registrationNumber: "kl-07-ab-1234", batteryKwh: 40.5, connectorType: "CCS2" };
const key = () => ({ "x-evspot-service-key": env.INTERNAL_SERVICE_KEY });

describe("a driver's cars", () => {
  it("are for signed-in drivers only", async () => {
    expect((await request(app).get("/cars")).status).toBe(401);
    for (const role of ["owner", "admin"] as const) expect((await (await signedIn({ role })).agent.get("/cars")).status).toBe(403);
  });

  it("are added, listed oldest first, changed and removed", async () => {
    const { agent } = await signedIn();
    expect((await agent.get("/cars")).body.data.cars).toEqual([]);
    const added = await agent.post("/cars").send(car);
    expect(added.status).toBe(201);
    expect(added.body.data.car).toMatchObject({ nickname: "Fortuner", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" });
    await agent
      .post("/cars")
      .send({ ...car, nickname: "Second" })
      .expect(201);
    const id = added.body.data.car.id as string;
    expect((await agent.patch(`/cars/${id}`).send({ nickname: "Renamed" })).body.data.car).toMatchObject({ nickname: "Renamed", batteryKwh: 40.5 });
    expect((await agent.get("/cars")).body.data.cars.map((c: { nickname: string }) => c.nickname)).toEqual(["Renamed", "Second"]);
    await agent.delete(`/cars/${id}`).expect(200);
    expect((await agent.get("/cars")).body.data.cars).toHaveLength(1);
  });

  it("are checked, and unknown fields refused", async () => {
    const { agent } = await signedIn();
    for (const bad of [
      { ...car, nickname: "" },
      { ...car, registrationNumber: "??" },
      { ...car, batteryKwh: 0 },
      { ...car, connectorType: "USB" },
      { ...car, userId: "x" },
    ]) {
      const res = await agent.post("/cars").send(bad);
      expect([res.status, res.body.code], JSON.stringify(bad)).toEqual([400, "VALIDATION"]);
    }
  });

  it("stop at ten", async () => {
    const { agent } = await signedIn();
    for (let i = 0; i < 10; i++) await agent.post("/cars").send(car).expect(201);
    expect((await agent.post("/cars").send(car)).body.message).toBe("You can save up to 10 cars.");
  });

  it("are out of reach of every other driver", async () => {
    const mine = await signedIn();
    const theirs = await signedIn();
    const id = (await mine.agent.post("/cars").send(car)).body.data.car.id as string;
    expect((await theirs.agent.patch(`/cars/${id}`).send({ nickname: "Mine now" })).status).toBe(404);
    expect((await theirs.agent.delete(`/cars/${id}`)).status).toBe(404);
    expect((await theirs.agent.delete("/cars/nonsense")).status).toBe(404);
    expect(await Car.countDocuments({ _id: id, nickname: "Fortuner" })).toBe(1);
  });
});

describe("others reading a driver's cars", () => {
  it("lets an admin list them, and 404s for an account that does not exist", async () => {
    const driver = await signedIn();
    await driver.agent.post("/cars").send(car);
    const { agent: admin } = await signedIn({ role: "admin" });
    const res = await admin.get(`/admin/users/${driver.account.id}/cars`);
    expect(res.body.data.cars).toEqual([expect.objectContaining({ nickname: "Fortuner" })]);
    expect((await admin.get("/admin/users/64b7f0c2a1b2c3d4e5f6a7b8/cars")).status).toBe(404);
    expect((await driver.agent.get(`/admin/users/${driver.account.id}/cars`)).status).toBe(403);
  });

  it("answers another service with one car, only if it is that driver's", async () => {
    const driver = await signedIn();
    const id = (await driver.agent.post("/cars").send(car)).body.data.car.id as string;
    const other = await createAccount();
    expect((await request(app).get(`/internal/users/${driver.account.id}/cars/${id}`).set(key())).body.data.car).toMatchObject({ id, connectorType: "CCS2" });
    expect((await request(app).get(`/internal/users/${other.id}/cars/${id}`).set(key())).status).toBe(404);
    expect((await request(app).get(`/internal/users/${driver.account.id}/cars/${id}`)).status).toBe(401);
  });
});

describe("the import from the old server's database", () => {
  it("copies missing cars once and hands over the notices that were still waiting", async () => {
    await Car.deleteMany({});
    const source = mongoose.connection.useDb(`${mongoose.connection.name.replace(/_test$/, "")}_source_test`).db!;
    await source.dropDatabase();
    const userId = new mongoose.Types.ObjectId();
    await source.collection("user_cars").insertOne({ userId, nickname: "Old car", connectorType: "CCS2", createdAt: new Date() });
    const waiting = { _id: new mongoose.Types.ObjectId(), userId, title: "Waiting", body: "Still to send", createdAt: new Date(), attempts: 2 };
    await source.collection("notification_outbox").insertMany([waiting, { userId, title: "Sent", body: "Done", createdAt: new Date(), deliveredAt: new Date() }]);
    const taken: string[] = [];
    const notifications = { deliver: async (n: { key: string }) => (taken.push(n.key), true) };

    expect(await importFromServer(source, mongoose.connection.db!, notifications, { apply: false })).toEqual({ cars: { missing: 1, inserted: 0 }, notices: { waiting: 1, delivered: 0 } });
    expect(taken).toEqual([]);
    expect(await importFromServer(source, mongoose.connection.db!, notifications, { apply: true })).toEqual({ cars: { missing: 1, inserted: 1 }, notices: { waiting: 1, delivered: 1 } });
    expect((await importFromServer(source, mongoose.connection.db!, notifications, { apply: true })).cars).toEqual({ missing: 0, inserted: 0 });
    expect(taken[0]).toBe(String(waiting._id));
    expect((await Car.find({ userId })).map((c) => c.nickname)).toEqual(["Old car"]);
    await source.dropDatabase();
  });
});
