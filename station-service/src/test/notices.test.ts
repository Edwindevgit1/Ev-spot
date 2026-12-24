/* What owners are told about their stations: reviews and blocks, kept on the station until the notification service has them. */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { env, plans, told, noticesTo, signedIn } = await setupIntegration("evspot_station_notice_test");
const { Station } = await import("@/models/station/station.model");
const { getDependencies } = await import("@/config/dependencies");
const { prepareStations } = await import("@/services/migration/prepareStations");

const admin = signedIn({ role: "admin" });
const body = { name: "Notice Charger", address: "Marine Drive, Ernakulam", latitude: 9.98, longitude: 76.28, connectors: [{ type: "CCS2" }], providerType: "station_owner" };
const newStation = async (subscribed = true) => {
  const owner = signedIn({ role: "owner", subscribed });
  const id = (await owner.agent.post("/stations").send(body)).body.data.station.id as string;
  return { owner, id, titles: () => noticesTo(owner.account.id).map((n) => n.title) };
};
const review = (id: string, decision: string, note?: string) => admin.agent.patch(`/admin/stations/${id}/review`).send({ decision, ...(note ? { note } : {}) });

describe("station notices", () => {
  it("tell the owner of a decision and of a block before the admin is answered, with the service key", async () => {
    const s = await newStation();
    expect(s.titles()).toEqual([]);
    await review(s.id, "approved");
    expect(s.titles()).toEqual(["Station approved"]);
    await admin.agent.patch(`/admin/stations/${s.id}/block`).send({ reason: "Fake listing" });
    expect(s.titles()).toEqual(["Station approved", "Station blocked"]);
    expect(noticesTo(s.owner.account.id).at(-1)!.body).toContain("Reason: Fake listing");
    await admin.agent.patch(`/admin/stations/${s.id}/unblock`);
    expect(s.titles().at(-1)).toBe("Station unblocked");
    expect(told.keys.at(-1)).toBe(env.INTERNAL_SERVICE_KEY);
  });

  it("tell an owner with a plan that drivers see the station, and one without that a plan is still needed", async () => {
    const subscribed = await newStation();
    await review(subscribed.id, "approved");
    expect(noticesTo(subscribed.owner.account.id).at(-1)!.body).toBe("Your charging station is approved and now visible to drivers.");
    const without = await newStation(false);
    await review(without.id, "approved");
    expect(noticesTo(without.owner.account.id).at(-1)!.body).toBe("Your charging station is approved. Drivers will see it once you purchase a subscription plan.");
  });

  it("wait to tell of an approval until the subscription service says whether there is a plan", async () => {
    const s = await newStation(false);
    plans.down = true;
    expect((await review(s.id, "approved")).status).toBe(200);
    expect(s.titles()).toEqual([]);
    plans.down = false;
    await getDependencies().stationNotices.sweep();
    expect(noticesTo(s.owner.account.id).map((n) => n.body)).toEqual(["Your charging station is approved. Drivers will see it once you purchase a subscription plan."]);
  });

  it("are not repeated by the owner's own changes", async () => {
    const s = await newStation();
    await review(s.id, "needs_correction", "Add the gate number");
    await s.owner.agent.patch(`/stations/${s.id}`).send({ status: "busy" });
    await s.owner.agent.patch(`/stations/${s.id}`).send({ name: "Renamed" });
    expect(s.titles()).toEqual(["Station needs correction"]);
    // The same decision again is a new decision.
    await review(s.id, "approved");
    await review(s.id, "approved");
    expect(s.titles().slice(1)).toEqual(["Station approved", "Station approved"]);
    expect(new Set(noticesTo(s.owner.account.id).map((n) => n.key)).size).toBe(3);
  });

  it("are sent later when the notification service did not take them", async () => {
    const s = await newStation();
    told.status = 503;
    expect((await review(s.id, "rejected", "Not a charger")).status).toBe(200);
    expect(s.titles()).toEqual([]);
    told.status = 200;
    await getDependencies().stationNotices.sweep();
    expect(s.titles()).toEqual(["Station rejected"]);
    expect(await getDependencies().stationNotices.sweep()).toBe(0);
  });

  it("are not sent again for stations the old server had already been told of", async () => {
    const s = await newStation();
    await review(s.id, "approved");
    // As a station saved before this service told owners itself: in step with the server, and no record of what was said.
    await Station.collection.updateOne({ code: (await Station.findById(s.id))!.code }, { $unset: { noticed: "" } });
    await prepareStations();
    await s.owner.agent.patch(`/stations/${s.id}`).send({ status: "busy" });
    await getDependencies().stationNotices.sweep();
    expect(s.titles()).toEqual(["Station approved"]);
  });

  it("removes a deleted station at once", async () => {
    const s = await newStation();
    expect((await s.owner.agent.delete(`/stations/${s.id}`)).status).toBe(200);
    expect(await Station.findById(s.id)).toBeNull();
  });
});
