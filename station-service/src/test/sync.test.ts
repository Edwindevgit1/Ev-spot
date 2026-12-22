/* Integration tests for the outbox that keeps the server's copy of every station up to date. */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { env, copy, sent, signedIn } = await setupIntegration("evspot_station_sync_test");
const { Station } = await import("@/models/station/station.model");
const { getDependencies } = await import("@/config/dependencies");

const owner = signedIn({ role: "owner" });
const admin = signedIn({ role: "admin" });
const body = { name: "Sync Charger", address: "Marine Drive, Ernakulam", latitude: 9.98, longitude: 76.28, connectors: [{ type: "CCS2" }], providerType: "station_owner" };
const add = async () => (await owner.agent.post("/stations").send(body)).body.data.station.id as string;

describe("the server's copy", () => {
  it("is sent each change before the request is answered, whole, with a rising version and the service key", async () => {
    const id = await add();
    await admin.agent.patch(`/admin/stations/${id}/review`).send({ decision: "approved" });
    await admin.agent.patch(`/admin/stations/${id}/block`).send({ reason: "Fake listing" });
    expect(sent(id).map((c) => c.version)).toEqual([1, 2, 3]);
    const last = sent(id).at(-1)!;
    expect("station" in last && last.station).toMatchObject({
      id,
      ownerId: owner.account.id,
      name: "Sync Charger",
      reviewStatus: "approved",
      blocked: true,
      blockReason: "Fake listing",
      status: "suspended",
    });
    expect("station" in last && last.station).not.toHaveProperty("reviewHistory");
    expect(copy.keys.at(-1)).toBe(env.INTERNAL_SERVICE_KEY);
    expect((await Station.findById(id))?.syncedVersion).toBe(3);
  });

  it("is brought up to date later when the server did not take a change, with the newest version only", async () => {
    const id = await add();
    copy.status = 503;
    expect((await owner.agent.patch(`/stations/${id}`).send({ status: "busy" })).status).toBe(200);
    expect((await owner.agent.patch(`/stations/${id}`).send({ status: "offline" })).status).toBe(200);
    expect(sent(id)).toHaveLength(1);
    copy.status = 200;
    await getDependencies().stationSync.sweep();
    expect(sent(id).map((c) => c.version)).toEqual([1, 3]);
    expect((await Station.findById(id))?.syncedVersion).toBe(3);
    expect(await getDependencies().stationSync.sweep()).toBe(0);
  });

  it("is told of a deletion, and only then is the station removed for good", async () => {
    const id = await add();
    copy.status = 503;
    expect((await owner.agent.delete(`/stations/${id}`)).status).toBe(200);
    expect((await Station.findById(id))?.deletedAt).toBeInstanceOf(Date);
    expect((await owner.agent.get("/stations")).body.data.stations.map((s: { id: string }) => s.id)).not.toContain(id);
    copy.status = 200;
    await getDependencies().stationSync.sweep();
    expect(sent(id).at(-1)).toEqual({ deletedId: id, version: 2 });
    expect(await Station.findById(id)).toBeNull();
  });
});
