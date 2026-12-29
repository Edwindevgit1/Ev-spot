import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, it, vi } from "vitest";
import { setupIntegration, subscribeOwner } from "./utils/integration";

const { app } = await setupIntegration("evspot_booking_test");
const { User } = await import("../../user-service/test/utils/user-models");
const { Station } = await import("../../station-service/test/utils/station-models");
const { Booking, NotificationOutbox: Notification } = await import("./utils/booking-models");
const { accessTokenFor } = await import("./utils/tokens");

let base = "";
beforeAll(() => {
  base = `http://127.0.0.1:${(app.listen(0).address() as AddressInfo).port}`;
});
afterAll(() => void app.close());

const as =
  (id: string, role: "user" | "owner" | "admin") =>
  (path: string, method = "GET", body?: unknown) =>
    fetch(base + path, {
      method,
      headers: { "content-type": "application/json", cookie: `ev_${id}_access=${accessTokenFor(id, role)}`, "x-session-role": id },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));

const IST = 330 * 60_000;
/** The ISO time of an IST hour, `daysAhead` days from today. */
const slot = (daysAhead: number, hour: number) => {
  const ist = new Date(Date.now() + IST);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysAhead, hour) - IST).toISOString();
};

// State shared by the steps below, which run in order.
let owner: any,
  otherOwner: any,
  a: any,
  b: any,
  c: any,
  stationId = "",
  carA = "",
  carB = "",
  carC = "";
const callA = () => as(a.id, "user");
const callB = () => as(b.id, "user");
const callOwner = () => as(owner.id, "owner");
const balance = async (call: ReturnType<typeof as>) => (await call("/wallet")).json.data.balancePaise as number;
const ownerBalance = async () => (await callOwner()("/owner/wallet")).json.data.balancePaise as number;
const FEE = 3000;
/** 30% to 80% of a 40.5 kWh battery is 20.25 kWh, which at 12 rupees per kWh is 243 rupees (24300 paise). */
const SOC = { socCurrent: 30, socTarget: 80 };
const SOC_Q = "&socCurrent=30&socTarget=80";
const minutes = (n: number) => new Date(Date.now() + n * 60_000);
/** Books C2 (the 22 kW charger). Booking costs only the 30 rupee fee, 3000 paise. Returns the booking id. */
const bookC2 = async (call: ReturnType<typeof as>, carId: string, startsAt: string) => {
  const r = await call("/bookings", "POST", { ...SOC, stationId, carId, startsAt, chargerIndex: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.data.booking.id as string;
};
const confirm = async (id: string) => assert.equal((await callOwner()(`/owner/bookings/${id}/confirm`, "PATCH")).json.data.booking.status, "confirmed");
/** Moves a booking's slot so that it starts `startIn` minutes from now. */
const moveSlot = (id: string, startIn: number) => Booking.updateOne({ _id: id }, { startsAt: minutes(startIn), endsAt: minutes(startIn + 60) });

describe("bookings: fee when booking, energy after charging, owner actions, cancellation rules and wallets", () => {
  it("sets up an owner, a station with three chargers, and drivers with cars and money", async () => {
    owner = await User.create({ name: "Olive Owner", email: "olive@example.test", role: "owner", ownerStatus: "approved", phone: "9876543230", emailVerified: true });
    otherOwner = await User.create({ name: "Other Owner", email: "other-owner@example.test", role: "owner", ownerStatus: "approved", phone: "9876543231", emailVerified: true });
    await subscribeOwner(owner._id);
    await subscribeOwner(otherOwner._id);
    const station = await Station.create({
      code: "EVS-000900",
      ownerId: owner._id,
      name: "Marine Drive Hub",
      address: "Marine Drive",
      latitude: 9.98,
      longitude: 76.28,
      connectors: [
        { type: "CCS2", powerKw: 50 },
        { type: "CCS2", powerKw: 22 },
        { type: "Type 2", powerKw: 7 },
      ],
      status: "available",
      providerType: "station_owner",
      reviewStatus: "approved",
      blocked: false,
      tariffPaisePerKwh: 1200,
    });
    stationId = station.id;
    a = await User.create({ name: "Asha Driver", email: "asha@example.test", role: "user", phone: "9876543240", emailVerified: true });
    b = await User.create({ name: "Bala Driver", email: "bala@example.test", role: "user", emailVerified: true });
    c = await User.create({ name: "Chitra Driver", email: "chitra@example.test", role: "user", emailVerified: true });
    const car = { nickname: "Fortuner", registrationNumber: "KL-07-AB-1234", batteryKwh: 40.5, connectorType: "CCS2" };
    carA = (await callA()("/cars", "POST", car)).json.data.car.id;
    carB = (await callB()("/cars", "POST", { ...car, registrationNumber: "KL-07-CD-5678" })).json.data.car.id;
    carC = (await as(c.id, "user")("/cars", "POST", car)).json.data.car.id;
    assert.equal((await callA()("/wallet/topup", "POST", { amountRupees: 1000 })).status, 200);
    assert.equal((await callB()("/wallet/topup", "POST", { amountRupees: 1000 })).status, 200);
  });

  it("estimates the energy from the battery levels and prices it at the station tariff, with a fixed 30 rupee fee paid now", async () => {
    const fast = (await callA()(`/bookings/quote?stationId=${stationId}&carId=${carA}${SOC_Q}&chargerIndex=0`)).json.data;
    assert.deepEqual(
      [fast.batteryKwh, fast.socCurrent, fast.socTarget, fast.energyKwh, fast.tariffPaisePerKwh, fast.estimatedCostPaise, fast.bookingFeePaise, fast.amountPaise, fast.chargerId],
      [40.5, 30, 80, 20.25, 1200, 24300, 3000, 3000, "EVS-000900-C1"],
    );
    assert.equal(fast.estimatedMinutes, 25, "20.25 kWh at 50 kW");
    // The energy needed does not depend on the charger; the time does.
    const slow = (await callA()(`/bookings/quote?stationId=${stationId}&carId=${carA}${SOC_Q}&chargerIndex=1`)).json.data;
    assert.deepEqual([slow.energyKwh, slow.estimatedCostPaise, slow.estimatedMinutes], [20.25, 24300, 56]);
    // The Type 2 charger does not fit a CCS2 car.
    assert.equal((await callA()(`/bookings/quote?stationId=${stationId}&carId=${carA}${SOC_Q}&chargerIndex=2`)).status, 400);
    // The levels must go up, and stay between 0 and 100.
    const q = (soc: string) => callA()(`/bookings/quote?stationId=${stationId}&carId=${carA}&chargerIndex=0${soc}`);
    assert.equal((await q("&socCurrent=80&socTarget=30")).status, 400);
    assert.equal((await q("&socCurrent=50&socTarget=50")).status, 400);
    assert.equal((await q("&socCurrent=30&socTarget=101")).status, 400);
    assert.equal((await q("&socCurrent=-5&socTarget=80")).status, 400);
    assert.equal((await q("&socTarget=80")).status, 400, "the current level is required");
    // A bigger charge costs proportionally more: 10% to 100% of 40.5 kWh is 36.45 kWh.
    assert.equal((await q("&socCurrent=10&socTarget=100")).json.data.energyKwh, 36.45);
  });

  it("books a slot as pending, takes only the booking fee, and keeps the slot to one booking per charger", async () => {
    const start = slot(1, 10);
    const first = await callA()("/bookings", "POST", { ...SOC, stationId, carId: carA, startsAt: start, chargerIndex: 0 });
    assert.equal(first.status, 201);
    const bk = first.json.data.booking;
    assert.deepEqual([bk.status, bk.chargerId, bk.chargerType, bk.bookingFeePaise, bk.estimatedCostPaise, bk.amountPaise], ["pending", "EVS-000900-C1", "DC", 3000, 24300, 3000]);
    assert.deepEqual([bk.socCurrent, bk.socTarget, bk.energyKwh, bk.tariffPaisePerKwh], [30, 80, 20.25, 1200]);
    assert.equal(await balance(callA()), 100000 - 3000);
    assert.equal(bk.freeCancelUntil, new Date(Date.parse(start) - 3 * 3600_000).toISOString());

    // Same charger, same hour: refused, and nothing is taken from the second driver.
    const clash = await callB()("/bookings", "POST", { ...SOC, stationId, carId: carB, startsAt: start, chargerIndex: 0 });
    assert.equal(clash.status, 409);
    assert.equal(clash.json.code, "SLOT_TAKEN");
    assert.equal(await balance(callB()), 100000);

    // The other charger at the same hour is free.
    assert.equal((await callB()("/bookings", "POST", { ...SOC, stationId, carId: carB, startsAt: start, chargerIndex: 1 })).status, 201);
    assert.equal(await balance(callB()), 100000 - 3000);

    // Not enough money, a slot in the past, a time off the hour, and one before opening are all refused.
    assert.equal((await as(c.id, "user")("/bookings", "POST", { ...SOC, stationId, carId: carC, startsAt: slot(2, 10), chargerIndex: 0 })).json.code, "INSUFFICIENT_BALANCE");
    assert.equal((await callA()("/bookings", "POST", { ...SOC, stationId, carId: carA, startsAt: slot(-1, 10), chargerIndex: 0 })).status, 400);
    assert.equal((await callA()("/bookings", "POST", { ...SOC, stationId, carId: carA, startsAt: new Date(Date.parse(slot(3, 10)) + 15 * 60_000).toISOString(), chargerIndex: 0 })).status, 400);
    assert.equal((await callA()("/bookings", "POST", { ...SOC, stationId, carId: carA, startsAt: slot(3, 5), chargerIndex: 0 })).status, 400);
    // The battery levels may both be left out, but not one of them, and the target must be above the current level.
    assert.equal((await callA()("/bookings", "POST", { stationId, carId: carA, startsAt: slot(3, 10), chargerIndex: 0, socTarget: 80 })).status, 400);
    assert.equal((await callA()("/bookings", "POST", { stationId, carId: carA, startsAt: slot(3, 10), chargerIndex: 0, socCurrent: 80, socTarget: 30 })).status, 400);
    assert.equal(await balance(callA()), 100000 - 3000, "none of the refused bookings took money");
    assert.equal(await Notification.countDocuments({ userId: owner._id }), 2, "the owner is told about each request");
  });

  it("shows the owner only their own bookings, with the customer, and keeps others out", async () => {
    const list = await callOwner()("/owner/bookings");
    assert.equal(list.status, 200);
    assert.equal(list.json.data.bookings.length, 2);
    assert.ok(list.json.data.bookings.every((x: any) => x.status === "pending" && x.stationName === "Marine Drive Hub" && x.cancellationRequested === false));
    assert.deepEqual(list.json.data.bookings.map((x: any) => x.customerName).sort(), ["Asha Driver", "Bala Driver"]);

    assert.equal((await as(otherOwner.id, "owner")("/owner/bookings")).json.data.bookings.length, 0);
    const id = list.json.data.bookings.find((x: any) => x.customerName === "Asha Driver").id;
    assert.equal((await as(otherOwner.id, "owner")(`/owner/bookings/${id}`)).status, 404);
    assert.equal((await callA()("/owner/bookings")).status, 403, "drivers cannot use the owner routes");
    assert.equal((await fetch(base + "/owner/bookings")).status, 401);
  });

  it("gives the owner every detail section, with the fee and the energy shown separately", async () => {
    const id = (await callOwner()("/owner/bookings")).json.data.bookings.find((x: any) => x.customerName === "Asha Driver").id;
    const d = (await callOwner()(`/owner/bookings/${id}`)).json.data.booking;
    assert.deepEqual([d.customer.name, d.customer.email, d.customer.phone], ["Asha Driver", "asha@example.test", "9876543240"]);
    assert.equal(d.customer.id, a.id);
    assert.deepEqual([d.vehicle.registrationNumber, d.vehicle.batteryKwh, d.vehicle.connectorType], ["KL-07-AB-1234", 40.5, "CCS2"]);
    assert.deepEqual([d.booking.chargerId, d.booking.chargerType, d.booking.durationMinutes, d.booking.energyKwh], ["EVS-000900-C1", "DC", 60, 20.25]);
    assert.deepEqual(
      [d.payment.amountPaise, d.payment.bookingFeePaise, d.payment.estimatedCostPaise, d.payment.method, d.payment.status, d.payment.refundStatus],
      [3000, 3000, 24300, "wallet", "paid", "none"],
    );
    assert.deepEqual(d.charging, { socCurrent: 30, socTarget: 80, estimatedEnergyKwh: 20.25, tariffPaisePerKwh: 1200, estimatedCostPaise: 24300, batteryKwh: 40.5 });
    assert.ok(d.payment.transactionId, "names the wallet transaction that paid");
    assert.equal(d.cancellationOpen, false);
    assert.equal(JSON.stringify(d).includes("passwordHash"), false);
  });

  it("rejects a pending booking only with a reason, and refunds the driver the booking fee", async () => {
    const id = (await callOwner()("/owner/bookings")).json.data.bookings.find((x: any) => x.customerName === "Asha Driver").id;
    assert.equal((await callOwner()(`/owner/bookings/${id}/reject`, "PATCH", {})).status, 400);
    assert.equal((await callOwner()(`/owner/bookings/${id}/reject`, "PATCH", { reason: "  " })).status, 400);
    assert.equal(await balance(callA()), 100000 - 3000, "nothing refunded yet");

    const rejected = await callOwner()(`/owner/bookings/${id}/reject`, "PATCH", { reason: "Charger is down for maintenance." });
    assert.equal(rejected.status, 200);
    const d = rejected.json.data.booking;
    assert.deepEqual([d.status, d.statusNote, d.payment.status, d.payment.refundStatus, d.payment.refundedPaise], ["rejected", "Charger is down for maintenance.", "refunded", "full", 3000]);
    assert.ok(d.payment.refundTransactionId);
    assert.equal(await balance(callA()), 100000, "the booking fee is refunded too");
    assert.equal(await ownerBalance(), 0, "the station earns nothing from a rejected booking");
    // Rejecting twice neither succeeds nor refunds twice.
    assert.equal((await callOwner()(`/owner/bookings/${id}/reject`, "PATCH", { reason: "again" })).status, 409);
    assert.equal(await balance(callA()), 100000);
    // The driver sees why, and the slot is free again.
    const mine = (await callA()("/bookings")).json.data.bookings[0];
    assert.deepEqual([mine.status, mine.statusNote], ["rejected", "Charger is down for maintenance."]);
    // Driver B still holds the other charger at this hour (booked above), and a driver can hold only one hour.
    // The point of this check is that the freed slot can be booked by someone, so driver C books it.
    await as(c.id, "user")("/wallet/topup", "POST", { amountRupees: 100 });
    assert.equal((await as(c.id, "user")("/bookings", "POST", { ...SOC, stationId, carId: carC, startsAt: slot(1, 10), chargerIndex: 0 })).status, 201);
  });

  it("asks the driver to pay for the energy the owner records, at the tariff booked, and completes the session only once they have paid", async () => {
    const id = (await callOwner()("/owner/bookings")).json.data.bookings.find((x: any) => x.customerName === "Bala Driver" && x.chargerId === "EVS-000900-C2").id;
    assert.equal((await callOwner()(`/owner/bookings/${id}/start`, "PATCH")).status, 409, "not confirmed yet");
    assert.equal((await callOwner()(`/owner/bookings/${id}/complete`, "PATCH", { consumedKwh: 5 })).status, 409, "not ongoing yet");
    await confirm(id);
    // The owner starts when the customer arrives, even though this slot is tomorrow.
    assert.equal((await callOwner()(`/owner/bookings/${id}/start`, "PATCH")).json.data.booking.status, "ongoing");
    assert.equal((await callOwner()(`/owner/bookings/${id}/reject`, "PATCH", { reason: "too late" })).status, 409, "an ongoing session cannot be rejected");

    // The energy delivered is required, not negative, and not more than the car's 40.5 kWh battery holds.
    assert.equal((await callOwner()(`/owner/bookings/${id}/complete`, "PATCH", {})).status, 400);
    assert.equal((await callOwner()(`/owner/bookings/${id}/complete`, "PATCH", { consumedKwh: -1 })).status, 400);
    assert.equal((await callOwner()(`/owner/bookings/${id}/complete`, "PATCH", { consumedKwh: 40.6 })).status, 400);

    // The owner raises the tariff after the booking. The driver still pays the 12 rupees they booked at.
    await Station.updateOne({ _id: stationId }, { tariffPaisePerKwh: 2000 });
    const before = await balance(callB());
    // Estimated 20.25 kWh, but 18.5 kWh was delivered: 18.5 x 12 = 222 rupees.
    const done = await callOwner()(`/owner/bookings/${id}/complete`, "PATCH", { consumedKwh: 18.5 });
    await Station.updateOne({ _id: stationId }, { tariffPaisePerKwh: 1200 });
    assert.equal(done.status, 200);
    const d = done.json.data.booking;
    // Not complete yet: the driver is asked to pay, and nothing has moved.
    assert.deepEqual([d.status, d.payment.consumedKwh, d.payment.consumedPaise, d.payment.energyDuePaise], ["awaiting_payment", 18.5, 22200, 22200]);
    assert.equal(d.timeline.completedAt, undefined);
    assert.equal(await balance(callB()), before, "nothing is taken from the driver until they pay");
    assert.equal(await ownerBalance(), 0, "the station is not paid until the driver pays");
    assert.equal(await Notification.countDocuments({ userId: b._id, title: "Pay for your charging session" }), 1);
    assert.equal((await callOwner()(`/owner/bookings/${id}/complete`, "PATCH", { consumedKwh: 18.5 })).status, 409, "already asked to pay");
    assert.equal((await callOwner()(`/owner/bookings/${id}/reject`, "PATCH", { reason: "too late" })).status, 409);

    // The driver sees what to pay, and only the driver who booked can pay.
    const mine = (await callB()("/bookings")).json.data.bookings.find((x: any) => x.id === id);
    assert.deepEqual([mine.status, mine.energyDuePaise, mine.consumedKwh], ["awaiting_payment", 22200, 18.5]);
    assert.equal((await callA()(`/bookings/${id}/pay`, "PATCH")).status, 404);

    // Paying from the wallet completes the session and pays the station fee plus energy.
    const paid = await callB()(`/bookings/${id}/pay`, "PATCH");
    assert.equal(paid.status, 200);
    assert.equal(paid.json.data.booking.status, "completed");
    assert.equal(await balance(callB()), before - 22200, "the 18.5 kWh delivered is charged at the booked 12 rupees each");
    const charged = (await callB()("/wallet")).json.data.transactions.find((t: any) => t.note === "Energy used (18.5 kWh)");
    assert.deepEqual([charged.type, charged.direction, charged.amountPaise], ["booking", "debit", 22200]);
    const detail = (await callOwner()(`/owner/bookings/${id}`)).json.data.booking;
    assert.deepEqual([detail.status, detail.payment.ownerEarnedPaise, detail.payment.status, detail.payment.refundStatus], ["completed", 25200, "paid", "none"]);
    assert.ok(detail.timeline.completedAt);
    assert.ok(detail.payment.energyPaymentTransactionId);
    assert.equal(await ownerBalance(), 25200, "the station earns the 30 rupee fee plus 18.5 kWh at 12 rupees");
    assert.equal(await Notification.countDocuments({ userId: owner._id, title: "Payment received" }), 1);
    // Paying again changes nothing.
    assert.equal((await callB()(`/bookings/${id}/pay`, "PATCH")).status, 409);
    assert.equal(await balance(callB()), before - 22200);
    assert.equal(await ownerBalance(), 25200);
  });

  it("gives the owner a wallet of their earnings, and keeps the two wallets apart", async () => {
    const w = (await callOwner()("/owner/wallet")).json.data;
    assert.equal(w.balancePaise, 25200);
    // Test mode: owners can add money, to pay for a plan.
    assert.equal(w.topUpEnabled, true);
    assert.equal(w.totals.earningsPaise, 25200);
    assert.equal(w.totals.creditsPaise, 25200);
    assert.equal(w.totals.debitsPaise, 0);
    assert.deepEqual(
      w.transactions.map((t: any) => [t.type, t.direction, t.amountPaise]),
      [["earning", "credit", 25200]],
    );
    assert.ok(w.transactions[0].bookingId);
    assert.equal((await callA()("/owner/wallet")).status, 403, "a driver has no owner wallet");
    assert.equal((await callOwner()("/wallet")).status, 403, "an owner cannot use the driver wallet");
    assert.equal((await callOwner()("/wallet/topup", "POST", { amountRupees: 100 })).status, 403, "an owner cannot add money");
    assert.equal((await fetch(base + "/owner/wallet")).status, 401);
  });

  it("starts as soon as the customer arrives, one session at a time per charger, and not after the slot has ended", async () => {
    const x = await bookC2(callA(), carA, slot(10, 10));
    const y = await bookC2(callA(), carA, slot(10, 11));
    await confirm(x);
    await confirm(y);
    // Starting does not wait for the slot: this one is ten days away.
    const started = await callOwner()(`/owner/bookings/${x}/start`, "PATCH");
    assert.equal(started.status, 200);
    assert.equal(started.json.data.booking.status, "ongoing");
    // The same charger is busy, so the next booking on it cannot start yet.
    const busy = await callOwner()(`/owner/bookings/${y}/start`, "PATCH");
    assert.equal(busy.status, 409);
    assert.match(busy.json.message, /in use by another session/);
    // A different charger is free.
    const other = await callA()("/bookings", "POST", { ...SOC, stationId, carId: carA, startsAt: slot(10, 12), chargerIndex: 0 });
    await confirm(other.json.data.booking.id);
    assert.equal((await callOwner()(`/owner/bookings/${other.json.data.booking.id}/start`, "PATCH")).status, 200);
    // Once that session is over, the next one can start.
    await Booking.updateOne({ _id: x }, { status: "cancelled", holdsSlot: false });
    // A slot that has already ended is too late.
    await Booking.updateOne({ _id: y }, { startsAt: minutes(-120), endsAt: minutes(-60) });
    const ended = await callOwner()(`/owner/bookings/${y}/start`, "PATCH");
    assert.equal(ended.status, 409);
    assert.match(ended.json.message, /slot has ended/);
    // Leave the charger as it was found for the steps below.
    await Booking.updateMany({ _id: { $in: [y, other.json.data.booking.id] } }, { status: "cancelled", holdsSlot: false });
  });

  it("records a reported issue and tells the driver, but not on a pending booking", async () => {
    const all = (await callOwner()("/owner/bookings")).json.data.bookings;
    const completed = all.find((x: any) => x.status === "completed");
    const pending = all.find((x: any) => x.status === "pending");
    assert.equal((await callOwner()(`/owner/bookings/${completed.id}/issues`, "POST", { kind: "charger_malfunction", note: "" })).status, 400);
    const r = await callOwner()(`/owner/bookings/${completed.id}/issues`, "POST", { kind: "charger_malfunction", note: "Cable was damaged." });
    assert.equal(r.status, 200);
    assert.deepEqual(
      r.json.data.booking.issues.map((i: any) => [i.kind, i.note]),
      [["charger_malfunction", "Cable was damaged."]],
    );
    assert.equal(await Notification.countDocuments({ userId: b._id, title: "An issue was reported on your booking" }), 1);
    assert.equal((await callOwner()(`/owner/bookings/${pending.id}/issues`, "POST", { kind: "other", note: "Not yet" })).status, 409);
  });

  it("cancels a pending booking at any time before it starts, with a full refund once", async () => {
    const before = await balance(callA());
    const id = await bookC2(callA(), carA, slot(2, 15));
    assert.equal(await balance(callA()), before - 3000);
    const cancelled = await callA()(`/bookings/${id}/cancel`, "PATCH");
    assert.equal(cancelled.json.data.booking.status, "cancelled");
    assert.deepEqual([cancelled.json.data.booking.paymentStatus, cancelled.json.data.booking.refundedPaise], ["refunded", 3000]);
    assert.equal(await balance(callA()), before);
    assert.equal((await callA()(`/bookings/${id}/cancel`, "PATCH")).status, 400);
    assert.equal(await balance(callA()), before, "no second refund");
    assert.equal((await callB()(`/bookings/${id}/cancel`, "PATCH")).status, 404, "another driver cannot cancel it");
  });

  it("lets a driver cancel a confirmed booking freely when it is more than 3 hours away", async () => {
    const before = await balance(callA());
    const id = await bookC2(callA(), carA, slot(3, 9));
    await confirm(id);
    const r = await callA()(`/bookings/${id}/cancel`, "PATCH");
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.data.booking.status, r.json.data.booking.paymentStatus, r.json.data.booking.cancellation], ["cancelled", "refunded", undefined]);
    assert.equal(await balance(callA()), before, "fully refunded with no owner approval");
  });

  it("within 3 hours, needs a reason and the owner's approval, and refunds everything only once approved", async () => {
    const before = await balance(callA());
    const earned = await ownerBalance();
    const id = await bookC2(callA(), carA, slot(4, 10));
    await confirm(id);
    await moveSlot(id, 20);

    assert.equal((await callA()(`/bookings/${id}/cancel`, "PATCH")).status, 400, "a reason is required");
    assert.equal((await callA()(`/bookings/${id}/cancel`, "PATCH", { reason: "no" })).status, 400);
    const asked = await callA()(`/bookings/${id}/cancel`, "PATCH", { reason: "My car broke down." });
    assert.equal(asked.status, 200);
    assert.deepEqual([asked.json.data.booking.status, asked.json.data.booking.cancellation.reason, asked.json.data.booking.cancellation.decision], ["confirmed", "My car broke down.", undefined]);
    assert.equal(await balance(callA()), before - 3000, "nothing is refunded until the owner approves");
    assert.equal((await callA()(`/bookings/${id}/cancel`, "PATCH", { reason: "again please" })).status, 409, "only one request");
    assert.equal(await Notification.countDocuments({ userId: owner._id, title: "Cancellation request" }), 1);

    const row = (await callOwner()("/owner/bookings")).json.data.bookings.find((x: any) => x.id === id);
    assert.equal(row.cancellationRequested, true);
    assert.equal((await callOwner()(`/owner/bookings/${id}`)).json.data.booking.cancellationOpen, true);
    assert.equal((await callOwner()(`/owner/bookings/${id}/start`, "PATCH")).status, 409, "the request is answered before the session starts");
    assert.equal((await as(otherOwner.id, "owner")(`/owner/bookings/${id}/cancellation/approve`, "PATCH")).status, 404);

    const approved = await callOwner()(`/owner/bookings/${id}/cancellation/approve`, "PATCH");
    assert.equal(approved.status, 200);
    const d = approved.json.data.booking;
    assert.deepEqual(
      [d.status, d.cancellation.decision, d.payment.status, d.payment.refundStatus, d.payment.refundedPaise, d.cancellationOpen],
      ["cancelled", "approved", "refunded", "full", 3000, false],
    );
    assert.equal(await balance(callA()), before, "the booking fee is refunded");
    assert.equal(await ownerBalance(), earned, "the station earns nothing when it approves");
    assert.equal((await callOwner()(`/owner/bookings/${id}/cancellation/approve`, "PATCH")).status, 409, "nothing left to decide");
    assert.equal(await balance(callA()), before);
    assert.equal(await Notification.countDocuments({ userId: a._id, title: "Your cancellation was approved" }), 1);
  });

  it("when the owner rejects a late cancellation, the booking fee is not refunded and the station keeps it", async () => {
    const before = await balance(callA());
    const earned = await ownerBalance();
    const id = await bookC2(callA(), carA, slot(5, 10));
    await confirm(id);
    await moveSlot(id, 90);
    assert.equal((await callA()(`/bookings/${id}/cancel`, "PATCH", { reason: "Change of plans." })).status, 200);

    const rejected = await callOwner()(`/owner/bookings/${id}/cancellation/reject`, "PATCH", { note: "Too late to resell the slot." });
    assert.equal(rejected.status, 200);
    const d = rejected.json.data.booking;
    assert.deepEqual(
      [d.status, d.cancellation.decision, d.cancellation.decisionNote, d.payment.status, d.payment.refundStatus, d.payment.refundedPaise, d.payment.ownerEarnedPaise],
      ["cancelled", "rejected", "Too late to resell the slot.", "paid", "none", 0, 3000],
    );
    assert.equal(await balance(callA()), before - FEE, "the 30 rupee booking fee is lost");
    assert.equal(await ownerBalance(), earned + FEE, "the station keeps the booking fee");
    const mine = (await callA()("/bookings")).json.data.bookings.find((x: any) => x.id === id);
    assert.match(mine.statusNote, /booking fee is not refunded/);
    assert.equal(await Notification.countDocuments({ userId: a._id, title: "Your cancellation was not approved" }), 1);
  });

  it("lets the owner cancel a confirmed booking with a reason: the driver is fully refunded, the slot is freed, and the station earns nothing", async () => {
    const before = await balance(callA());
    const earned = await ownerBalance();
    const id = await bookC2(callA(), carA, slot(12, 10));
    // Only a confirmed booking can be cancelled by the station. A pending one is rejected instead.
    assert.equal((await callOwner()(`/owner/bookings/${id}/cancel`, "PATCH", { reason: "Charger offline." })).status, 409);
    await confirm(id);
    assert.equal((await callOwner()(`/owner/bookings/${id}/cancel`, "PATCH", {})).status, 400, "a reason is required");
    assert.equal((await callOwner()(`/owner/bookings/${id}/cancel`, "PATCH", { reason: " " })).status, 400);
    assert.equal((await as(otherOwner.id, "owner")(`/owner/bookings/${id}/cancel`, "PATCH", { reason: "Not mine." })).status, 404);
    assert.equal((await callA()(`/owner/bookings/${id}/cancel`, "PATCH", { reason: "I am the driver." })).status, 403);
    assert.equal(await balance(callA()), before - FEE, "nothing refunded until the owner cancels");

    const r = await callOwner()(`/owner/bookings/${id}/cancel`, "PATCH", { reason: "The charger is being repaired." });
    assert.equal(r.status, 200);
    const d = r.json.data.booking;
    assert.deepEqual(
      [d.status, d.statusNote, d.payment.status, d.payment.refundStatus, d.payment.refundedPaise],
      ["cancelled", "Cancelled by the station: The charger is being repaired.", "refunded", "full", 3000],
    );
    assert.ok(d.timeline.cancelledAt);
    assert.equal(await balance(callA()), before, "the driver gets the booking fee back");
    assert.equal(await ownerBalance(), earned, "the station earns nothing from a booking it cancels");
    assert.equal(await Notification.countDocuments({ userId: a._id, title: "Your booking was cancelled by the station" }), 1);
    // The driver sees why, and a second cancel neither errors silently nor refunds twice.
    const mine = (await callA()("/bookings")).json.data.bookings.find((x: any) => x.id === id);
    assert.deepEqual([mine.status, mine.statusNote], ["cancelled", "Cancelled by the station: The charger is being repaired."]);
    assert.equal((await callOwner()(`/owner/bookings/${id}/cancel`, "PATCH", { reason: "Again." })).status, 409);
    assert.equal(await balance(callA()), before);
    // The slot is free again.
    assert.equal((await callA()("/bookings", "POST", { ...SOC, stationId, carId: carA, startsAt: slot(12, 10), chargerIndex: 1 })).status, 201);
  });

  it("counts the owner's cancel as approval when the driver had already asked to cancel", async () => {
    const before = await balance(callA());
    const id = await bookC2(callA(), carA, slot(13, 10));
    await confirm(id);
    await moveSlot(id, 90);
    assert.equal((await callA()(`/bookings/${id}/cancel`, "PATCH", { reason: "Change of plans." })).status, 200);
    assert.equal((await callOwner()("/owner/bookings")).json.data.bookings.find((x: any) => x.id === id).cancellationRequested, true);

    const r = await callOwner()(`/owner/bookings/${id}/cancel`, "PATCH", { reason: "No problem, cancelled." });
    assert.equal(r.status, 200);
    const d = r.json.data.booking;
    assert.deepEqual([d.status, d.cancellation.decision, d.cancellation.decisionNote, d.cancellationOpen, d.payment.refundedPaise], ["cancelled", "approved", "No problem, cancelled.", false, 3000]);
    assert.equal(await balance(callA()), before, "refunded in full");
    // A cancelled booking no longer shows an open request.
    assert.equal((await callOwner()("/owner/bookings")).json.data.bookings.find((x: any) => x.id === id).cancellationRequested, false);
    assert.equal((await Notification.countDocuments({ userId: a._id, title: "Your cancellation was approved" })) >= 1, true);
  });

  it("approves a late cancellation by itself when the owner does not answer before the slot begins", async () => {
    const before = await balance(callA());
    const id = await bookC2(callA(), carA, slot(6, 10));
    await confirm(id);
    await moveSlot(id, 60);
    assert.equal((await callA()(`/bookings/${id}/cancel`, "PATCH", { reason: "Stuck in traffic." })).status, 200);
    await Booking.updateOne({ _id: id }, { startsAt: minutes(-1), endsAt: minutes(59) });
    const mine = (await callA()("/bookings")).json.data.bookings.find((x: any) => x.id === id);
    assert.deepEqual([mine.status, mine.cancellation.decision, mine.cancellation.auto, mine.paymentStatus], ["cancelled", "approved", true, "refunded"]);
    assert.equal(await balance(callA()), before, "the driver is not penalised for the owner's silence");
  });

  it("rejects and refunds a pending booking the owner never answered once its slot has begun", async () => {
    const before = await balance(callA());
    const id = await bookC2(callA(), carA, slot(7, 9));
    await Booking.updateOne({ _id: id }, { startsAt: minutes(-5), endsAt: minutes(55) });
    const mine = (await callA()("/bookings")).json.data.bookings.find((x: any) => x.id === id);
    assert.equal(mine.status, "rejected");
    assert.equal(mine.statusNote, "The station did not confirm before the slot started.");
    assert.equal(await balance(callA()), before);
  });

  it("refuses payment when the wallet is short, leaves the session awaiting payment, and completes it once the driver has added the money", async () => {
    const d = await User.create({ name: "Divya Driver", email: "divya@example.test", role: "user", emailVerified: true });
    const callD = as(d.id, "user");
    const carD = (await callD("/cars", "POST", { nickname: "Nexon", registrationNumber: "KL-07-EF-9012", batteryKwh: 40.5, connectorType: "CCS2" })).json.data.car.id;
    await callD("/wallet/topup", "POST", { amountRupees: 40 });
    const earned = await ownerBalance();

    // Only the 30 rupee fee is needed to book, so a 40 rupee wallet is enough.
    const id = await bookC2(callD, carD, slot(8, 10));
    assert.equal(await balance(callD), 1000);
    await confirm(id);
    assert.equal((await callOwner()(`/owner/bookings/${id}/start`, "PATCH")).status, 200);
    // 10 kWh delivered is 120 rupees, but only 10 rupees are left.
    const asked = await callOwner()(`/owner/bookings/${id}/complete`, "PATCH", { consumedKwh: 10 });
    assert.deepEqual([asked.json.data.booking.status, asked.json.data.booking.payment.energyDuePaise], ["awaiting_payment", 12000]);

    const refused = await callD(`/bookings/${id}/pay`, "PATCH");
    assert.equal(refused.status, 400);
    assert.equal(refused.json.code, "INSUFFICIENT_BALANCE");
    assert.equal(await balance(callD), 1000, "nothing is taken, and the wallet never goes below zero");
    assert.equal((await callD("/bookings")).json.data.bookings.find((x: any) => x.id === id).status, "awaiting_payment");
    assert.equal(await ownerBalance(), earned, "the station is not paid yet");

    await callD("/wallet/topup", "POST", { amountRupees: 100 });
    assert.equal((await callD(`/bookings/${id}/pay`, "PATCH")).status, 400, "11 rupees is still not 120");
    await callD("/wallet/topup", "POST", { amountRupees: 20 });
    assert.equal(await balance(callD), 13000);
    const paid = await callD(`/bookings/${id}/pay`, "PATCH");
    assert.equal(paid.status, 200);
    assert.equal(paid.json.data.booking.status, "completed");
    assert.equal(await balance(callD), 1000);
    assert.equal(await ownerBalance(), earned + 15000, "the 30 rupee fee plus 10 kWh at 12 rupees");
    const w = (await callD("/wallet")).json.data;
    assert.equal(w.balancePaise, w.totals.creditsPaise - w.totals.debitsPaise);
  });

  it("completes at once when no energy was delivered, because there is nothing to pay", async () => {
    const earned = await ownerBalance();
    const id = await bookC2(callA(), carA, slot(11, 10));
    await confirm(id);
    assert.equal((await callOwner()(`/owner/bookings/${id}/start`, "PATCH")).status, 200);
    const done = await callOwner()(`/owner/bookings/${id}/complete`, "PATCH", { consumedKwh: 0 });
    assert.equal(done.status, 200);
    assert.deepEqual([done.json.data.booking.status, done.json.data.booking.payment.consumedPaise, done.json.data.booking.payment.ownerEarnedPaise], ["completed", 0, 3000]);
    assert.equal(await ownerBalance(), earned + FEE, "the station keeps the booking fee");
    assert.equal((await callA()(`/bookings/${id}/pay`, "PATCH")).status, 409, "nothing to pay");
  });

  it("totals each wallet: credits minus debits is the balance", async () => {
    const w = (await callA()("/wallet")).json.data;
    assert.equal(w.totals.topUpsPaise, 100000);
    assert.equal(w.totals.earningsPaise, 0);
    assert.equal(
      w.totals.refundsPaise,
      w.refunds.reduce((sum: number, t: any) => sum + t.amountPaise, 0),
    );
    assert.equal(w.balancePaise, w.totals.creditsPaise - w.totals.debitsPaise);
    const o = (await callOwner()("/owner/wallet")).json.data;
    assert.equal(o.balancePaise, 25200 + FEE + 15000 + FEE, "earnings from the paid sessions, the kept fee, and the zero-energy session");
    assert.equal(o.totals.earningsPaise, o.balancePaise);
    assert.equal(o.balancePaise, o.totals.creditsPaise - o.totals.debitsPaise);
  });

  it("books without battery levels, and has the station enter them when charging starts", async () => {
    await as(c.id, "user")("/wallet/topup", "POST", { amountRupees: 100 });
    const request = { stationId, carId: carC, startsAt: slot(5, 15), chargerIndex: 0 };
    assert.equal((await as(c.id, "user")("/bookings", "POST", { ...request, socCurrent: 30 })).status, 400, "one level alone");
    const made = await as(c.id, "user")("/bookings", "POST", request);
    assert.equal(made.status, 201);
    const id = made.json.data.booking.id;
    assert.deepEqual([made.json.data.booking.socCurrent, made.json.data.booking.energyKwh], [undefined, 0]);
    await confirm(id);
    assert.equal((await callOwner()(`/owner/bookings/${id}/start`, "PATCH")).status, 400, "the levels are needed now");
    assert.equal((await callOwner()(`/owner/bookings/${id}/start`, "PATCH", { socCurrent: 80, socTarget: 30 })).status, 400);
    const started = await callOwner()(`/owner/bookings/${id}/start`, "PATCH", SOC);
    assert.equal(started.json.data.booking.status, "ongoing");
    assert.deepEqual(started.json.data.booking.charging.estimatedEnergyKwh, 20.25);
  });

  it("replaces the booked battery levels with the ones the station reads on arrival", async () => {
    await as(c.id, "user")("/wallet/topup", "POST", { amountRupees: 100 });
    const made = await as(c.id, "user")("/bookings", "POST", { ...SOC, stationId, carId: carC, startsAt: slot(6, 15), chargerIndex: 1 });
    assert.equal(made.status, 201);
    const id = made.json.data.booking.id;
    await confirm(id);
    const started = await callOwner()(`/owner/bookings/${id}/start`, "PATCH", { socCurrent: 10, socTarget: 90 });
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const { socCurrent, socTarget, estimatedEnergyKwh } = started.json.data.booking.charging;
    assert.deepEqual([socCurrent, socTarget, estimatedEnergyKwh], [10, 90, 32.4]);
  });

  it("gives the rest of a slot back once a session finishes, and says when a session must end for the next booking", async () => {
    const { ChargingLinkService } = await import("../src/charging-link/charging-link.service");
    const { BookingsService } = await import("../src/bookings/bookings.service");
    const { running } = await import("./utils/running");
    for (const d of [a, b, c]) await as(d.id, "user")("/wallet/topup", "POST", { amountRupees: 500 });
    await Booking.updateMany({ status: "ongoing" }, { status: "completed" });
    const first = await bookC2(callA(), carA, slot(8, 13));
    const next = await bookC2(callB(), carB, slot(8, 14));
    await confirm(first);
    assert.equal((await callOwner()(`/owner/bookings/${first}/start`, "PATCH")).status, 200);
    const session = await running(ChargingLinkService).sessionOnCharger(stationId, 1);
    assert.equal(session?.stopBy, slot(8, 14));

    // Still charging when the next slot begins: both sides are told once.
    await Booking.updateOne({ _id: first }, { startsAt: minutes(-61), endsAt: minutes(-1) });
    await Booking.updateOne({ _id: next }, { startsAt: minutes(-1), endsAt: minutes(59) });
    await running(BookingsService).noticeOverruns();
    await running(BookingsService).noticeOverruns();
    assert.equal(await Notification.countDocuments({ title: "Stop charging now" }), 2);
  });

  it("books a slot already running while the charger is idle, and lets the station still answer it", async () => {
    // Half past one, eight days from now, by this service's clock.
    const half = new Date(Date.parse(slot(9, 13)) + 30 * 60_000);
    await Booking.updateMany({ status: "ongoing" }, { status: "completed" });
    const earlier = await bookC2(callA(), carA, slot(9, 13));
    await confirm(earlier);
    await callOwner()(`/owner/bookings/${earlier}/start`, "PATCH");
    const request = { ...SOC, stationId, carId: carC, startsAt: slot(9, 13), chargerIndex: 1 };
    vi.useFakeTimers({ toFake: ["Date"], now: half });
    try {
      assert.equal((await as(c.id, "user")("/bookings", "POST", request)).status, 409, "still charging");
      assert.equal((await callOwner()(`/owner/bookings/${earlier}/complete`, "PATCH", { consumedKwh: 5 })).status, 200);
      const made = await as(c.id, "user")("/bookings", "POST", request);
      assert.equal(made.status, 201, JSON.stringify(made.json));
      await confirm(made.json.data.booking.id);
    } finally {
      vi.useRealTimers();
    }
  });
});
