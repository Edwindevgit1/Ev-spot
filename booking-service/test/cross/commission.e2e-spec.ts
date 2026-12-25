/*
 * A booking on a commission plan, end to end across the two services: nothing is taken until the driver pays, the owner is
 * then paid the net amount once, and the server records its cut.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { appWorld } from "./test-world";

const world = await appWorld("evspot_commission_test");
const { mongoose, owner, driver, bookedId, charged } = world;
const { CommissionTransaction } = world.models;

beforeAll(world.start);

describe("commission on a booking", () => {
  it("is taken from a paid session only, once", async () => {
    const o = await owner("commission");
    const d = await driver();
    const balance = async () => (await o.agent.get("/owner/wallet").expect(200)).body.data.balancePaise as number;
    const records = (bookingId: string) => CommissionTransaction.find({ bookingId: new mongoose.Types.ObjectId(bookingId) });

    const rejected = await bookedId(d, o);
    await o.agent.patch(`/owner/bookings/${rejected}/reject`).send({ reason: "Closed that day" }).expect(200);
    expect(await records(rejected)).toHaveLength(0);

    const id = await charged(d, o);
    expect(await records(id)).toHaveLength(0);
    const before = await balance();
    await d.agent.patch(`/bookings/${id}/pay`).expect(200);

    const [record, ...more] = await records(id);
    expect(more).toHaveLength(0);
    expect(record!.commissionPaise).toBe(Math.round(record!.grossPaise / 10));
    expect(record!.ownerNetPaise).toBe(record!.grossPaise - record!.commissionPaise);
    expect(record!.ownerWalletTransactionId).toBeTruthy();
    expect((await balance()) - before).toBe(record!.ownerNetPaise);

    await d.agent.patch(`/bookings/${id}/pay`).expect(409);
    expect(await records(id)).toHaveLength(1);
    expect((await balance()) - before).toBe(record!.ownerNetPaise);
  });
});
