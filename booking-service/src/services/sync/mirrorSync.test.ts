/* The server's read-only copy: every kind of write reaches it, in order, and a server that is down only delays it. */
import mongoose from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { setupIntegration } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_booking_mirror_test");
const { core } = await import("../../test/core.setup");
const { getDependencies } = await import("../../config/dependencies");
const { Booking } = await import("../../modules/booking/models/booking.model");
const { CoreUnavailableError } = await import("../clients/core.client");
const { MirrorSync } = await import("./mirrorSync");

const { mirrorSync } = getDependencies();
const copy = (_id: unknown) => core.mongoose.connection.db!.collection("bookings").findOne({ _id: _id as mongoose.Types.ObjectId });
const mine = async (_id: unknown) => (await Booking.collection.findOne({ _id: _id as mongoose.Types.ObjectId }))!;
let hour = 0;
const booking = () => {
  const startsAt = new Date(Date.UTC(2030, 0, 1, hour++));
  const id = () => new mongoose.Types.ObjectId();
  return new Booking({
    userId: id(),
    stationId: id(),
    carId: id(),
    stationName: "Hub",
    carLabel: "Kona",
    startsAt,
    endsAt: new Date(startsAt.getTime() + 3_600_000),
    chargerIndex: 0,
    holdsSlot: true,
    energyKwh: 10,
    status: "pending",
    amountPaise: 3000,
    paymentStatus: "paid",
  });
};

describe("MirrorSync", () => {
  it("sends a new booking, then every later change made by save, update or find-and-update", async () => {
    const b = await booking().save();
    await mirrorSync.flush();
    expect((await copy(b._id))!.mirrorVersion).toBe(1);
    expect(await mine(b._id)).not.toHaveProperty("mirrorPending");

    b.set("status", "confirmed");
    await b.save();
    await mirrorSync.flush();
    expect(await copy(b._id)).toMatchObject({ status: "confirmed", mirrorVersion: 2 });

    await Booking.updateOne({ _id: b._id }, { $set: { carLabel: "Nexon" } });
    await mirrorSync.flush();
    expect(await copy(b._id)).toMatchObject({ carLabel: "Nexon", mirrorVersion: 3 });

    await Booking.findOneAndUpdate({ _id: b._id }, { status: "cancelled" });
    await mirrorSync.flush();
    const stored = await copy(b._id);
    expect(stored).toMatchObject({ status: "cancelled", mirrorVersion: 4 });
    expect(stored).not.toHaveProperty("mirrorPending");
  });

  it("does not mark a record that was saved without a change", async () => {
    const b = await booking().save();
    await mirrorSync.flush();
    await b.save();
    expect(await mine(b._id)).toMatchObject({ mirrorVersion: 1 });
    expect(await mine(b._id)).not.toHaveProperty("mirrorPending");
  });

  it("keeps a record waiting while the server is down, and sends it on a later pass", async () => {
    const down = new MirrorSync({ sendCopy: () => Promise.reject(new CoreUnavailableError("test")) });
    const b = await booking().save();
    expect(await down.flush()).toBe(0);
    expect(await mine(b._id)).toMatchObject({ mirrorPending: true });
    expect(await copy(b._id)).toBeNull();
    expect(await mirrorSync.flush()).toBeGreaterThanOrEqual(1);
    expect(await copy(b._id)).not.toBeNull();
  });

  it("sends again a record that changed while it was being sent", async () => {
    const b = await booking().save();
    const seen: number[] = [];
    let changed = false;
    const slow = new MirrorSync({
      sendCopy: async (_kind, record) => {
        if (String(record._id) !== b.id) return;
        seen.push(record.mirrorVersion as number);
        if (changed) return;
        changed = true;
        await Booking.updateOne({ _id: b._id }, { status: "confirmed" });
      },
    });
    await slow.flush();
    expect(await mine(b._id)).toMatchObject({ mirrorPending: true, mirrorVersion: 2 });
    await slow.flush();
    expect(seen).toEqual([1, 2]);
    expect(await mine(b._id)).not.toHaveProperty("mirrorPending");
  });

  it("is never overtaken by an older version arriving late", async () => {
    const b = await booking().save();
    await Booking.updateOne({ _id: b._id }, { status: "confirmed" });
    await mirrorSync.flush();
    const { mirrorPending: _pending, ...record } = await mine(b._id);
    await getDependencies().core.sendCopy("booking", { ...record, status: "pending", mirrorVersion: 1 });
    expect(await copy(b._id)).toMatchObject({ status: "confirmed", mirrorVersion: 2 });
  });

  it("has sent what a request changed by the time the request is answered", async () => {
    const { agent } = await signedIn();
    const client = getDependencies().core;
    const send = client.sendCopy.bind(client);
    const slow = vi.spyOn(client, "sendCopy").mockImplementation(async (kind, record) => {
      await new Promise((r) => setTimeout(r, 200));
      await send(kind, record);
    });
    const b = await booking().save();
    // Any change request: this one names a booking that does not exist.
    await agent.patch(`/bookings/${new mongoose.Types.ObjectId().toString()}/cancel`).send({}).expect(404);
    expect(await copy(b._id)).not.toBeNull();
    slow.mockRestore();
  });

  it("makes a caller who arrives during a pass wait for one that started after their change", async () => {
    const sent: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const sync = new MirrorSync({
      sendCopy: async (_kind, record) => {
        await held;
        sent.push(String(record._id));
      },
    });
    await mirrorSync.flush();
    await booking().save();
    const first = sync.flush();
    await new Promise((r) => setTimeout(r, 100));
    const later = await booking().save();
    const second = sync.flush();
    release();
    await second;
    expect(sent).toContain(later.id);
    await first;
  });
});
