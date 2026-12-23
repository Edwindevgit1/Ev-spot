/* Integration tests for what the chat service asks of this one: who is on a booking or walk-in, and whether it is over. */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { getEnv } from "../../config/env";
import { setupIntegration } from "../../test/integration";

const { app, signedIn } = await setupIntegration("evspot_booking_chat_link_test");
const { Booking } = await import("../booking/models/booking.model");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");

const SERVICE = { "x-evspot-service-key": getEnv().INTERNAL_SERVICE_KEY };
const ask = (kind: string, id: string) => request(app).get(`/internal/chat/session?kind=${kind}&id=${id}`).set(SERVICE);

async function walkInAt() {
  const owner = await signedIn({ role: "owner" });
  const driver = await signedIn({ name: "Asha Nair" });
  const station = await Station.create({
    ownerId: owner.account.id,
    code: `EVS-${Math.floor(100000 + Math.random() * 899999)}`,
    name: "Kochi Central",
    address: "Somewhere in Kerala",
    providerType: "station_owner",
    latitude: 9.93,
    longitude: 76.26,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    reviewStatus: "approved",
  });
  const car = await driver.agent.post("/cars").send({ nickname: "Nexon EV", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" }).expect(201);
  const asked = await driver.agent.post("/walk-ins").send({ stationId: station.id, carId: car.body.data.car.id }).expect(201);
  return { owner, driver, stationId: station.id as string, id: asked.body.data.walkIn.id as string };
}

describe("GET /internal/chat/session", () => {
  it("names the driver, the owner and the station of a walk-in, and says it is open", async () => {
    const { owner, driver, id } = await walkInAt();
    const res = await ask("walk_in", id).expect(200);
    expect(res.body.data.session).toEqual({
      kind: "walk_in",
      id,
      driverId: driver.account.id,
      ownerId: owner.account.id,
      driverName: "Asha Nair",
      stationName: "Kochi Central",
      open: true,
    });
  });

  it("says a session that is over is not open", async () => {
    const { id } = await walkInAt();
    await WalkIn.updateOne({ _id: id }, { status: "cancelled" });
    expect((await ask("walk_in", id).expect(200)).body.data.session.open).toBe(false);
  });

  it("finds the owner of an old booking through its station", async () => {
    const { owner, driver, stationId } = await walkInAt();
    const now = Date.now();
    const booking = await Booking.create({
      userId: driver.account.id,
      stationId,
      stationName: "Kochi Central",
      chargerIndex: 0,
      chargerId: "C1",
      carId: "64b000000000000000000001",
      carLabel: "Nexon EV",
      car: { nickname: "Nexon EV", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" },
      startsAt: new Date(now + 3_600_000),
      endsAt: new Date(now + 7_200_000),
      energyKwh: 20,
      amountPaise: 3000,
      bookingFeePaise: 3000,
      energyPaise: 0,
      paymentStatus: "paid",
      paymentMethod: "wallet",
      status: "confirmed",
      holdsSlot: true,
      tariffPaisePerKwh: 1000,
    });
    const res = await ask("booking", booking.id as string).expect(200);
    expect(res.body.data.session).toMatchObject({ ownerId: owner.account.id, driverId: driver.account.id, open: true });
  });

  it("answers null for a session that does not exist, and refuses a bad id or a missing service key", async () => {
    expect((await ask("booking", "64b0000000000000000000aa").expect(200)).body.data.session).toBeNull();
    await ask("booking", "nope").expect(400);
    await ask("something", "64b0000000000000000000aa").expect(400);
    await request(app).get("/internal/chat/session?kind=booking&id=64b0000000000000000000aa").expect(401);
  });
});
