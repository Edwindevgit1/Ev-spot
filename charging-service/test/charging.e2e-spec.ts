/*
 * Integration tests: what a charger reports becomes an energy record, the energy reaches the booking service once, and
 * the driver and the station's owner can follow it.
 */
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { recordFrom } from "../src/charging/infrastructure/persistence/relational/mappers/charging-record.mapper";
import { simulate } from "../src/simulator/simulate";
import { objectId, SERVICE_KEY, setupIntegration } from "./utils/integration";
import { database } from "./utils/test-app";

const { app, url, booking, signedIn, register, startedOn, sweepNow } = await setupIntegration("evspot_charging_test");

beforeEach(() => {
  booking.down = false;
  booking.answer = undefined;
  booking.reports.length = 0;
});

const recordOf = async (id: string) => {
  const { rows } = await database().query("SELECT * FROM charging_records WHERE session_id = $1 ORDER BY started_at DESC LIMIT 1", [id]);
  return rows[0] ? recordFrom(rows[0]) : null;
};
const recordsWhere = async (column: "station_id" | "session_id", value: string) =>
  (await database().query(`SELECT count(*) AS n FROM charging_records WHERE ${column} = $1`, [value])).rows[0].n as number;

describe("who may report", () => {
  it("refuses a report without a registered charger's key", async () => {
    const driver = signedIn();
    for (const res of [
      await request(app).post("/charger/start").send({ meterWh: 0 }),
      await request(app).post("/charger/start").set("x-evspot-charger-key", "evc_wrong").send({ meterWh: 0 }),
      await driver.agent.post("/charger/stop").send({ meterWh: 0 }),
    ]) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("CHARGER_KEY_INVALID");
    }
  });

  it("stores the hash of a key, never the key", async () => {
    const charger = await register();
    const stored = (await database().query("SELECT * FROM chargers")).rows;
    expect(JSON.stringify(stored)).not.toContain(charger.key);
  });

  it("refuses readings that are not what a meter gives", async () => {
    const charger = await register();
    startedOn(charger);
    for (const body of [{}, { meterWh: -1 }, { meterWh: 1.5 }, { meterWh: 5, socPercent: 101 }, { meterWh: 5, consumedKwh: 3 }]) expect((await charger.send("start", body)).status).toBe(400);
  });
});

describe("a session, from start to stop", () => {
  it("records the meter, and gives the booking service the energy delivered", async () => {
    const charger = await register();
    const session = startedOn(charger, { kind: "booking" });

    const started = await charger.send("start", { meterWh: 500_000, socPercent: 20 });
    await charger.send("meter", { meterWh: 504_000, powerKw: 30, socPercent: 30 });
    const reading = await charger.send("meter", { meterWh: 508_250, powerKw: 28, socPercent: 40 });
    const stopped = await charger.send("stop", { meterWh: 512_500, socPercent: 50 });

    expect(started.status).toBe(200);
    expect(started.body.data.record).toMatchObject({ kind: "booking", sessionId: session.id, status: "charging", consumedKwh: 0, expectedKwh: 24.3 });
    expect(reading.body.data.record).toMatchObject({ consumedKwh: 8.25, powerKw: 28, socPercent: 40 });
    expect(stopped.body.data.record).toMatchObject({ status: "stopped", consumedKwh: 12.5, powerKw: 0, billing: { state: "recorded", bookedKwh: 12.5 } });
    expect(booking.reports).toEqual([{ kind: "booking", id: session.id, consumedKwh: 12.5 }]);
    expect(booking.keys.at(-1)).toBe(SERVICE_KEY);
    expect((await recordOf(session.id))?.readings).toHaveLength(2);
  });

  it("ends the session on the first reading after the next booked slot has begun", async () => {
    const charger = await register();
    const session = startedOn(charger, { kind: "booking" });
    await charger.send("start", { meterWh: 0 });
    session.stopBy = new Date(Date.now() + 60_000).toISOString();
    expect((await charger.send("meter", { meterWh: 1000 })).body.data.record.status).toBe("charging");
    session.stopBy = new Date(Date.now() - 1000).toISOString();
    expect((await charger.send("meter", { meterWh: 2000 })).body.data.record).toMatchObject({ status: "stopped", consumedKwh: 2 });
    expect(booking.reports).toContainEqual({ kind: "booking", id: session.id, consumedKwh: 2 });
  });

  it("cannot start unless the station has started a session on that charger", async () => {
    const charger = await register();
    startedOn({ stationId: charger.stationId, chargerIndex: 1 });

    const res = await charger.send("start", { meterWh: 0 });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("NO_SESSION");
    expect(await recordsWhere("station_id", charger.stationId)).toBe(0);
  });

  it("says so when the booking service cannot be asked", async () => {
    const charger = await register();
    booking.down = true;

    const res = await charger.send("start", { meterWh: 0 });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  it("answers a repeated start or stop without a second record or report", async () => {
    const charger = await register();
    const session = startedOn(charger);

    const [a, b] = await Promise.all([charger.send("start", { meterWh: 1000 }), charger.send("start", { meterWh: 1000 })]);
    const first = await charger.send("stop", { meterWh: 4000 });
    const again = await charger.send("stop", { meterWh: 4000 });

    expect(a.body.data.record.id).toBe(b.body.data.record.id);
    expect(again.body.data.record.id).toBe(first.body.data.record.id);
    expect(booking.reports).toHaveLength(1);
    expect(await recordsWhere("session_id", session.id)).toBe(1);
  });

  it("never lets the energy go down: a late reading changes nothing, and one below the start is refused", async () => {
    const charger = await register();
    startedOn(charger);
    await charger.send("start", { meterWh: 10_000 });
    await charger.send("meter", { meterWh: 15_000 });

    const late = await charger.send("meter", { meterWh: 12_000 });
    const below = await charger.send("meter", { meterWh: 9_000 });
    const tooHigh = await charger.send("meter", { meterWh: 10_000 + 1_000_001 });
    const stopped = await charger.send("stop", { meterWh: 14_000 });

    expect(late.body.data.record.consumedKwh).toBe(5);
    expect(below.body.code).toBe("METER_INVALID");
    expect(tooHigh.body.code).toBe("METER_INVALID");
    expect(stopped.body.data.record.consumedKwh).toBe(5);
  });

  it("refuses a reading or a stop when nothing is being recorded", async () => {
    const charger = await register();
    for (const step of ["meter", "stop"] as const) expect((await charger.send(step, { meterWh: 1 })).body.code).toBe("NOT_CHARGING");
  });

  it("closes a session the charger never stopped when the next one begins", async () => {
    const charger = await register();
    const first = startedOn(charger);
    await charger.send("start", { meterWh: 1000 });
    await charger.send("meter", { meterWh: 3000 });
    const second = startedOn(charger);

    const res = await charger.send("start", { meterWh: 9000 });

    expect(res.body.data.record).toMatchObject({ sessionId: second.id, status: "charging", consumedKwh: 0 });
    expect(await recordOf(first.id)).toMatchObject({ status: "stopped", consumedKwh: 2, report: { state: "abandoned" } });
    expect(booking.reports).toHaveLength(0);
  });
});

describe("getting the energy to the booking service", () => {
  it("keeps the reading while the booking service is away, and sends it afterwards", async () => {
    const charger = await register();
    const session = startedOn(charger);
    await charger.send("start", { meterWh: 0 });
    booking.down = true;

    const stopped = await charger.send("stop", { meterWh: 6000 });
    await sweepNow();

    expect(stopped.status).toBe(200);
    expect(stopped.body.data.record).toMatchObject({ status: "stopped", consumedKwh: 6, billing: { state: "pending" } });
    expect(stopped.body.data.record.billing.reason).toBeUndefined();
    expect((await recordOf(session.id))?.report).toMatchObject({ state: "pending", attempts: 2 });

    booking.down = false;
    await sweepNow();

    expect(booking.reports).toEqual([{ kind: "walk_in", id: session.id, consumedKwh: 6 }]);
    expect((await recordOf(session.id))?.report).toMatchObject({ state: "recorded", bookedKwh: 6 });
  });

  it("does not record the same session again while its reading is still waiting", async () => {
    const charger = await register();
    startedOn(charger);
    await charger.send("start", { meterWh: 0 });
    // It answers who is on the charger, but cannot take the energy.
    booking.answer = { outcome: "nonsense" } as never;
    await charger.send("stop", { meterWh: 6000 });

    const res = await charger.send("start", { meterWh: 6000 });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("REPORT_PENDING");
    booking.answer = undefined;
    await sweepNow();
  });

  it("keeps the owner's figure when they entered it first", async () => {
    const charger = await register();
    startedOn(charger);
    await charger.send("start", { meterWh: 0 });
    booking.answer = { outcome: "already_finished", consumedKwh: 5 };

    const res = await charger.send("stop", { meterWh: 6000 });

    expect(res.body.data.record).toMatchObject({ consumedKwh: 6, billing: { state: "already_finished", bookedKwh: 5 } });
  });

  it("keeps the booking service's reason when it cannot take the reading, and allows the session to be recorded again", async () => {
    const charger = await register();
    startedOn(charger);
    await charger.send("start", { meterWh: 0 });
    booking.answer = { outcome: "refused", reason: "Enter the energy delivered, up to the battery size." };

    const refused = await charger.send("stop", { meterWh: 0 });
    const restarted = await charger.send("start", { meterWh: 0 });

    expect(refused.body.data.record.billing).toEqual({ state: "refused", reason: "Enter the energy delivered, up to the battery size." });
    expect(restarted.status).toBe(200);
    expect(restarted.body.data.record.id).not.toBe(refused.body.data.record.id);
    await charger.send("stop", { meterWh: 0 });
  });
});

describe("following a session", () => {
  async function recorded() {
    const driver = signedIn();
    const owner = signedIn({ role: "owner" });
    const charger = await register();
    const session = startedOn(charger, { userId: driver.account.id, ownerId: owner.account.id });
    await charger.send("start", { meterWh: 0 });
    await charger.send("meter", { meterWh: 2500, powerKw: 22 });
    return { driver, owner, charger, session };
  }

  it("shows the driver and the station's owner, and nobody else", async () => {
    const { driver, owner, session } = await recorded();
    const address = `/charging/sessions/walk_in/${session.id}`;

    for (const who of [driver, owner]) expect((await who.agent.get(address)).body.data.record).toMatchObject({ consumedKwh: 2.5, powerKw: 22, status: "charging" });
    expect((await signedIn().agent.get(address)).body.data.record).toBeNull();
    expect((await signedIn({ role: "owner" }).agent.get(address)).body.data.record).toBeNull();
    expect((await request(app).get(address)).status).toBe(401);
  });

  it("is empty for a session no charger recorded, and refuses a bad address", async () => {
    const { agent } = signedIn();
    expect((await agent.get(`/charging/sessions/booking/${objectId()}`)).body.data).toEqual({ record: null });
    expect((await agent.get(`/charging/sessions/car/${objectId()}`)).status).toBe(400);
    expect((await agent.get("/charging/sessions/booking/123")).status).toBe(400);
  });

  it("lists an owner's energy records, to owners only", async () => {
    const { driver, owner, session } = await recorded();

    const list = await owner.agent.get("/owner/charging/records");

    expect(list.body.data.records.map((r: { sessionId: string }) => r.sessionId)).toEqual([session.id]);
    expect((await signedIn({ role: "owner" }).agent.get("/owner/charging/records")).body.data.records).toEqual([]);
    expect((await driver.agent.get("/owner/charging/records")).status).toBe(403);
  });
});

describe("the simulator", () => {
  it("runs a whole session against the service", async () => {
    const charger = await register();
    const session = startedOn(charger);
    const lines: string[] = [];

    const record = await simulate({ url, key: charger.key, kwh: 4, steps: 4, intervalSeconds: 0.01, socPercent: 20, batteryKwh: 40, log: (line) => lines.push(line) });

    expect(record).toMatchObject({ sessionId: session.id, consumedKwh: 4, socPercent: 30, billing: { state: "recorded", bookedKwh: 4 } });
    expect(lines.at(-1)).toContain("Stopped at 4 kWh");
  });

  it("stops with what it has delivered when interrupted", async () => {
    const charger = await register();
    startedOn(charger);
    const stop = new AbortController();

    const record = await simulate({ url, key: charger.key, kwh: 10, steps: 10, intervalSeconds: 0.01, log: (line) => line.includes("2 kWh") && stop.abort(), signal: stop.signal });

    expect(record).toMatchObject({ status: "stopped", consumedKwh: 2 });
  });

  it("reports why it was refused", async () => {
    const charger = await register();
    await expect(simulate({ url, key: charger.key, kwh: 1, steps: 1, intervalSeconds: 0 })).rejects.toThrow(/No session has been started/);
  });
});
