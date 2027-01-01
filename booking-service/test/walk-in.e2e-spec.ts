/*
 * Integration tests for walk-ins: a driver asks for a charger at a station, the owner checks and accepts one, enters the
 * battery levels, enters the energy delivered, and the driver pays the exact cost from the wallet.
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./utils/integration";

const { app, signedIn } = await setupIntegration("evspot_walkin_test");
const { WalkIn } = await import("./utils/booking-models");
const { Station } = await import("../../station-service/test/utils/station-models");
const { Wallet } = await import("../../wallet-service/test/utils/wallet-models");

const nexon = { nickname: "Nexon EV", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" };
const DEFAULT_TARIFF = 1000; // ₹10 per kWh, in paise

/** An approved station with a CCS2 fast charger (index 0) and a Type 2 slow one (index 1). */
async function stationOf(ownerId: string, name = "Kochi Central") {
  return await Station.create({
    ownerId,
    code: `EVS-${Math.floor(100000 + Math.random() * 899999)}`,
    name,
    address: "Somewhere in Kerala",
    providerType: "station_owner",
    latitude: 9.93,
    longitude: 76.26,
    connectors: [
      { type: "CCS2", powerKw: 60 },
      { type: "Type 2", powerKw: 22 },
    ],
    reviewStatus: "approved",
  });
}

async function fundWallet(userId: string, paise: number) {
  await Wallet.findOneAndUpdate({ userId }, { $set: { balancePaise: paise } }, { upsert: true });
}
const balanceOf = async (userId: string) => (await Wallet.findOne({ userId }))?.balancePaise ?? 0;

/** A driver with a car, who has asked for a charger at the station. */
async function driverAt(stationId: string) {
  const driver = await signedIn();
  const car = await driver.agent.post("/cars").send(nexon).expect(201);
  const asked = await driver.agent.post("/walk-ins").send({ stationId, carId: car.body.data.car.id });
  return { ...driver, carId: car.body.data.car.id as string, asked };
}

describe("walk-ins: who may use them", () => {
  it("needs a session", async () => {
    expect((await request(app).get("/walk-ins")).status).toBe(401);
  });

  it("drivers ask for a charger, owners do not", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    expect((await ownerAgent.post("/walk-ins").send({ stationId: station.id, carId: "64b7f0c2a1b2c3d4e5f6a7b8" })).status).toBe(403);
    expect((await ownerAgent.get("/owner/walk-ins")).status).toBe(200);
  });
});

describe("walk-ins: asking for a charger", () => {
  it("opens a request the station can see", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);

    const { asked } = await driverAt(station.id);

    expect(asked.status).toBe(201);
    expect(asked.body.data.walkIn).toMatchObject({ status: "requested", active: true, stationName: "Kochi Central", carLabel: "Nexon EV · KL-07-AB-1234" });
  });

  it("allows only one walk-in in progress per driver", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);

    const second = await driver.agent.post("/walk-ins").send({ stationId: station.id, carId: driver.carId });

    expect(second.status).toBe(409);
  });

  it("refuses an unknown station and a car whose connector the station lacks", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const { agent } = await signedIn();
    const type1 = await agent
      .post("/cars")
      .send({ ...nexon, connectorType: "Type 1" })
      .expect(201);

    expect((await agent.post("/walk-ins").send({ stationId: "64b7f0c2a1b2c3d4e5f6a7b8", carId: type1.body.data.car.id })).status).toBe(404);
    const res = await agent.post("/walk-ins").send({ stationId: station.id, carId: type1.body.data.car.id });
    expect(res.status).toBe(400);
  });

  it("refuses a station that is not approved", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const pending = await Station.create({
      ownerId: owner.id,
      code: "EVS-900001",
      name: "Pending",
      address: "x",
      providerType: "station_owner",
      latitude: 9.9,
      longitude: 76.2,
      connectors: [{ type: "CCS2", powerKw: 60 }],
      reviewStatus: "pending",
    });
    const driver = await signedIn();
    const car = await driver.agent.post("/cars").send(nexon).expect(201);

    const res = await driver.agent.post("/walk-ins").send({ stationId: pending.id, carId: car.body.data.car.id });
    expect(res.status).toBe(404);
  });
});

describe("walk-ins: the owner checks and accepts", () => {
  it("lists the walk-ins at the owner's stations, with the station's chargers", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    await driverAt(station.id);

    const res = await ownerAgent.get("/owner/walk-ins").expect(200);

    expect(res.body.data.walkIns).toHaveLength(1);
    expect(res.body.data.walkIns[0]).toMatchObject({ status: "requested", stationName: "Kochi Central", carLabel: "Nexon EV · KL-07-AB-1234" });
    const id = res.body.data.walkIns[0].id;
    const detail = await ownerAgent.get(`/owner/walk-ins/${id}`).expect(200);
    expect(detail.body.data.walkIn.vehicle).toMatchObject({ batteryKwh: 40.5, connectorType: "CCS2" });
    expect(detail.body.data.walkIn.station.connectors).toEqual([
      { type: "CCS2", powerKw: 60 },
      { type: "Type 2", powerKw: 22 },
    ]);
    expect(detail.body.data.walkIn.customer.name.length).toBeGreaterThan(0);
  });

  it("reserves a charger that fits the car", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const { asked } = await driverAt(station.id);
    const id = asked.body.data.walkIn.id;

    const res = await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 });

    expect(res.status).toBe(200);
    expect(res.body.data.walkIn).toMatchObject({ status: "accepted", charger: { connector: "CCS2", powerKw: 60, type: "DC" } });
    expect(res.body.data.walkIn.charger.id).toMatch(/-C1$/);
  });

  it("refuses a charger that does not fit the car, and a charger already in use", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const first = await driverAt(station.id);
    const second = await driverAt(station.id);

    expect((await ownerAgent.patch(`/owner/walk-ins/${first.asked.body.data.walkIn.id}/accept`).send({ chargerIndex: 1 })).status).toBe(400);
    await ownerAgent.patch(`/owner/walk-ins/${first.asked.body.data.walkIn.id}/accept`).send({ chargerIndex: 0 }).expect(200);
    expect((await ownerAgent.patch(`/owner/walk-ins/${second.asked.body.data.walkIn.id}/accept`).send({ chargerIndex: 0 })).status).toBe(409);
  });

  it("does not let another owner touch the walk-in", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const { asked } = await driverAt(station.id);
    const { agent: stranger } = await signedIn({ role: "owner" });

    expect((await stranger.patch(`/owner/walk-ins/${asked.body.data.walkIn.id}/accept`).send({ chargerIndex: 0 })).status).toBe(404);
    expect((await WalkIn.findById(asked.body.data.walkIn.id))?.status).toBe("requested");
  });

  it("declines a request with a reason, and then the driver can ask again", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);

    const res = await ownerAgent.patch(`/owner/walk-ins/${driver.asked.body.data.walkIn.id}/reject`).send({ reason: "Both chargers are out of order" });

    expect(res.body.data.walkIn).toMatchObject({ status: "rejected", active: false, statusNote: "Both chargers are out of order" });
    const again = await driver.agent.post("/walk-ins").send({ stationId: station.id, carId: driver.carId });
    expect(again.status).toBe(201);
  });
});

describe("walk-ins: first come, first served", () => {
  it("reserves only for whoever asked first, and moves the next driver up", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const first = await driverAt(station.id);
    const second = await driverAt(station.id);
    const firstId = first.asked.body.data.walkIn.id;
    const secondId = second.asked.body.data.walkIn.id;
    const positionOf = async (driver: typeof first) => (await driver.agent.get("/walk-ins").expect(200)).body.data.walkIns[0].queuePosition;

    expect(await positionOf(first)).toBe(1);
    expect(await positionOf(second)).toBe(2);
    expect((await ownerAgent.get(`/owner/walk-ins/${secondId}`).expect(200)).body.data.walkIn.queuePosition).toBe(2);
    expect((await ownerAgent.patch(`/owner/walk-ins/${secondId}/accept`).send({ chargerIndex: 0 })).status).toBe(409);
    expect((await WalkIn.findById(secondId))?.status).toBe("requested");

    await ownerAgent.patch(`/owner/walk-ins/${firstId}/reject`).send({ reason: "Driver has left" }).expect(200);

    expect(await positionOf(second)).toBe(1);
    await ownerAgent.patch(`/owner/walk-ins/${secondId}/accept`).send({ chargerIndex: 0 }).expect(200);
  });
});

describe("walk-ins: charging, the exact cost, and payment", () => {
  it("runs from the battery levels, to the energy delivered, to a paid session", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);
    const id = driver.asked.body.data.walkIn.id;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);

    const started = await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send({ socCurrent: 20, socTarget: 80 });
    expect(started.status).toBe(200);
    expect(started.body.data.walkIn).toMatchObject({ status: "charging", charging: { socCurrent: 20, socTarget: 80, energyKwh: 24.3 } });

    const finished = await ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: 10 });
    expect(finished.status).toBe(200);
    expect(finished.body.data.walkIn).toMatchObject({ status: "awaiting_payment", payment: { consumedKwh: 10, consumedPaise: 10 * DEFAULT_TARIFF } });

    // The driver cannot pay more than the wallet holds.
    await fundWallet(driver.account.id, 5000);
    const short = await driver.agent.post(`/walk-ins/${id}/pay`);
    expect(short.status).toBe(400);
    expect(short.body.code).toBe("INSUFFICIENT_BALANCE");
    expect((await WalkIn.findById(id))?.status).toBe("awaiting_payment");

    await fundWallet(driver.account.id, 20000);
    const paid = await driver.agent.post(`/walk-ins/${id}/pay`);
    expect(paid.status).toBe(200);
    expect(paid.body.data.walkIn).toMatchObject({ status: "completed", active: false });
    expect(await balanceOf(driver.account.id)).toBe(20000 - 10 * DEFAULT_TARIFF);
    expect(await balanceOf(owner.id)).toBe(10 * DEFAULT_TARIFF);

    // Paying twice is refused, and the money does not move again.
    expect((await driver.agent.post(`/walk-ins/${id}/pay`)).status).toBe(409);
    expect(await balanceOf(driver.account.id)).toBe(20000 - 10 * DEFAULT_TARIFF);
  });

  it("refuses bad battery levels, and finishing before charging starts", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);
    const id = driver.asked.body.data.walkIn.id;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);

    expect((await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send({ socCurrent: 80, socTarget: 20 })).status).toBe(400);
    expect((await ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: 5 })).status).toBe(409);
  });

  it("frees the charger once the session is finished, so the next walk-in can use it", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const first = await driverAt(station.id);
    const id = first.asked.body.data.walkIn.id;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send({ socCurrent: 10, socTarget: 50 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: 4 }).expect(200);

    const second = await driverAt(station.id);
    expect((await ownerAgent.patch(`/owner/walk-ins/${second.asked.body.data.walkIn.id}/accept`).send({ chargerIndex: 0 })).status).toBe(200);
  });
});

describe("walk-ins: the driver cancels", () => {
  it("cancels a request before a charger is reserved, and it charges nothing", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);
    await fundWallet(driver.account.id, 9000);

    const res = await driver.agent.post(`/walk-ins/${driver.asked.body.data.walkIn.id}/cancel`);

    expect(res.status).toBe(200);
    expect(res.body.data.walkIn).toMatchObject({ status: "cancelled", active: false });
    expect(await balanceOf(driver.account.id)).toBe(9000);
  });

  it("cannot cancel once charging has started", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);
    const id = driver.asked.body.data.walkIn.id;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send({ socCurrent: 10, socTarget: 50 }).expect(200);

    expect((await driver.agent.post(`/walk-ins/${id}/cancel`)).status).toBe(409);
  });
});

describe("walk-ins: the owner cancels a reserved charger", () => {
  it("cancels a reservation before charging, frees the charger, and tells the driver", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const first = await driverAt(station.id);
    const id = first.asked.body.data.walkIn.id;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);

    const res = await ownerAgent.patch(`/owner/walk-ins/${id}/cancel`).send({ reason: "Charger is being repaired" });

    expect(res.status).toBe(200);
    expect(res.body.data.walkIn).toMatchObject({ status: "cancelled", active: false, statusNote: "Cancelled by the station: Charger is being repaired" });
    const second = await driverAt(station.id);
    expect((await ownerAgent.patch(`/owner/walk-ins/${second.asked.body.data.walkIn.id}/accept`).send({ chargerIndex: 0 })).status).toBe(200);
  });

  it("cannot cancel a reservation once charging has started, and needs a reason", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);
    const id = driver.asked.body.data.walkIn.id;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);

    expect((await ownerAgent.patch(`/owner/walk-ins/${id}/cancel`).send({})).status).toBe(400);
    await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send({ socCurrent: 10, socTarget: 50 }).expect(200);
    expect((await ownerAgent.patch(`/owner/walk-ins/${id}/cancel`).send({ reason: "Too late" })).status).toBe(409);
  });
});

describe("walk-ins: what the owner sees before charging starts", () => {
  it("shows the driver's name, the charger class, and the car's battery", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);
    const id = driver.asked.body.data.walkIn.id;

    const res = await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);

    expect(res.body.data.walkIn).toMatchObject({ charger: { type: "DC" }, vehicle: { batteryKwh: 40.5 } });
    expect(res.body.data.walkIn.customer.name.length).toBeGreaterThan(0);
  });
});

describe("walk-ins: the driver sees the payment once the owner finishes", () => {
  it("lists the walk-in as awaiting payment, with the amount due, in the driver's own list", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await stationOf(owner.id);
    const driver = await driverAt(station.id);
    const id = driver.asked.body.data.walkIn.id;
    await ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/start`).send({ socCurrent: 20, socTarget: 80 }).expect(200);
    await ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: 10 }).expect(200);

    const list = await driver.agent.get("/walk-ins").expect(200);

    expect(list.body.data.walkIns).toEqual([expect.objectContaining({ id, status: "awaiting_payment", active: true, consumedPaise: 10 * DEFAULT_TARIFF })]);
  });
});
