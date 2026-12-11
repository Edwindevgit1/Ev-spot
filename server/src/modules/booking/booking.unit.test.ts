/*
 * Unit tests for the charging and payment rules of a booking. No database: the repositories, wallet and notifications
 * are replaced with mocks, so each test checks one rule and what the service asked its collaborators to do.
 * The full workflow against a real database is in booking.test.ts.
 */
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOKING_MESSAGES } from "../../shared/constants/messages.js";
import { ERROR_CODES } from "../../shared/constants/errorCodes.js";
import { AppError } from "../../shared/errors/AppError.js";
import { DEFAULT_TARIFF_PAISE_PER_KWH } from "../station/models/station.model.js";
import { BOOKING_FEE_PAISE, chargerCurrent } from "./constants/booking.constants.js";
import { isCancellationOpen, paidParts, paymentStatusFor } from "./rules/booking.rules.js";
import { BookingService, chargeMinutes, chargerIdFor, energyFromSoc, tariffOf } from "./services/booking.service.js";

const id = () => new mongoose.Types.ObjectId();

// ---------------------------------------------------------------------------------------------- pure calculations

describe("energyFromSoc: energy needed = battery × (target − current) ÷ 100", () => {
  it("works out the energy for a normal charge", () => {
    expect(energyFromSoc(60, 20, 80)).toBe(36);
    expect(energyFromSoc(40, 10, 100)).toBe(36);
  });

  it("rounds to 0.01 kWh", () => {
    // 45.3 × 17 ÷ 100 = 7.701
    expect(energyFromSoc(45.3, 33, 50)).toBe(7.7);
    expect(energyFromSoc(77.4, 21, 80)).toBe(45.67);
  });

  it("is zero when the levels are the same", () => {
    expect(energyFromSoc(60, 50, 50)).toBe(0);
  });
});

describe("chargeMinutes: time to deliver the energy at the charger's power", () => {
  it("rounds up to whole minutes", () => {
    expect(chargeMinutes(36, 60)).toBe(36);
    expect(chargeMinutes(10, 7.4)).toBe(82); // 81.08… minutes
  });

  it("is unknown when the charger's power is missing, zero or negative", () => {
    expect(chargeMinutes(36)).toBeUndefined();
    expect(chargeMinutes(36, 0)).toBeUndefined();
    expect(chargeMinutes(36, -50)).toBeUndefined();
  });
});

describe("tariffOf and chargerIdFor", () => {
  it("uses the station's own price, or the default for stations saved before tariffs existed", () => {
    expect(tariffOf({ tariffPaisePerKwh: 1800 } as never)).toBe(1800);
    expect(tariffOf({} as never)).toBe(DEFAULT_TARIFF_PAISE_PER_KWH);
  });

  it("names a charger by the station code and its 1-based number", () => {
    expect(chargerIdFor({ code: "EVS-000007", _id: id() } as never, 0)).toBe("EVS-000007-C1");
    expect(chargerIdFor({ code: "EVS-000007", _id: id() } as never, 2)).toBe("EVS-000007-C3");
  });

  it("falls back to the end of the id when the station has no code yet", () => {
    const stationId = new mongoose.Types.ObjectId("64b7f0c2a1b2c3d4e5f6a7b8");
    expect(chargerIdFor({ _id: stationId } as never, 1)).toBe("F6A7B8-C2");
  });
});

describe("chargerCurrent: AC or DC by connector", () => {
  it("treats Type 1 and Type 2 as AC, and CCS, CHAdeMO and Tesla as DC", () => {
    expect(chargerCurrent("Type 1")).toBe("AC");
    expect(chargerCurrent("Type 2", 150)).toBe("AC");
    expect(chargerCurrent("CCS2")).toBe("DC");
    expect(chargerCurrent("CHAdeMO")).toBe("DC");
    expect(chargerCurrent("Tesla")).toBe("DC");
  });

  it("decides GB/T by power: up to 22 kW is AC, above it (or unknown) is DC", () => {
    expect(chargerCurrent("GB/T", 22)).toBe("AC");
    expect(chargerCurrent("GB/T", 22.1)).toBe("DC");
    expect(chargerCurrent("GB/T")).toBe("DC");
  });
});

describe("booking money rules", () => {
  it("paymentStatusFor: paid, partially refunded or refunded", () => {
    expect(paymentStatusFor(0, 3000)).toBe("paid");
    expect(paymentStatusFor(1000, 3000)).toBe("partially_refunded");
    expect(paymentStatusFor(3000, 3000)).toBe("refunded");
    expect(paymentStatusFor(5000, 3000)).toBe("refunded");
  });

  it("paidParts: splits the fee from the energy paid up front", () => {
    expect(paidParts({ amountPaise: 3000, bookingFeePaise: 3000, energyPaise: 0 } as never)).toEqual({ feePaise: 3000, energyPaise: 0 });
    // A booking made before the fee existed: everything paid was energy.
    expect(paidParts({ amountPaise: 45000 } as never)).toEqual({ feePaise: 0, energyPaise: 45000 });
  });

  it("isCancellationOpen: only a confirmed booking with an undecided request", () => {
    const requestedAt = new Date();
    expect(isCancellationOpen({ status: "confirmed", cancellationRequest: { requestedAt } } as never)).toBe(true);
    expect(isCancellationOpen({ status: "confirmed", cancellationRequest: { requestedAt, decision: "approved" } } as never)).toBe(false);
    expect(isCancellationOpen({ status: "pending", cancellationRequest: { requestedAt } } as never)).toBe(false);
    expect(isCancellationOpen({ status: "confirmed" } as never)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------- BookingService

/** A BookingService whose collaborators are all mocks. Each test sets only what it needs. */
function makeService() {
  const bookings = {
    create: vi.fn(),
    transition: vi.fn(),
    findOwned: vi.fn(),
    setRefundTransaction: vi.fn(),
    findStalePending: vi.fn().mockResolvedValue([]),
    findStaleCancellationRequests: vi.fn().mockResolvedValue([]),
  };
  const wallet = {
    pay: vi.fn().mockResolvedValue("tx-pay"),
    refund: vi.fn().mockResolvedValue("tx-refund"),
    earn: vi.fn().mockResolvedValue("tx-earn"),
  };
  const cars = { findOwned: vi.fn() };
  const stations = { findApprovedById: vi.fn() };
  const notify = vi.fn().mockResolvedValue(undefined);
  const commission = { split: vi.fn(), markCredited: vi.fn() };
  const service = new BookingService(bookings as never, wallet as never, cars as never, stations as never, notify, commission as never);
  return { service, bookings, wallet, cars, stations, notify, commission };
}

const station = (connectors: { type: string; powerKw?: number }[]) => ({ _id: id(), ownerId: id(), name: "Kochi Hub", code: "EVS-000001", tariffPaisePerKwh: 1200, connectors });
const car = (connectorType = "CCS2", batteryKwh: number | undefined = 60) => ({ _id: id(), nickname: "Nexon", connectorType, batteryKwh });

/** Expects `promise` to fail with an AppError of this status, and returns it for more checks. */
async function expectAppError(promise: Promise<unknown>, statusCode: number, message?: string): Promise<AppError> {
  const error = await promise.then(
    () => {
      throw new Error("expected the call to fail");
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).statusCode).toBe(statusCode);
  if (message) expect((error as AppError).message).toBe(message);
  return error as AppError;
}

describe("BookingService.quote", () => {
  it("prices the estimated energy at the station tariff, plus the fixed booking fee paid now", async () => {
    const { service, stations, cars } = makeService();
    stations.findApprovedById.mockResolvedValue(station([{ type: "CCS2", powerKw: 60 }]));
    cars.findOwned.mockResolvedValue(car("CCS2", 60));

    const q = await service.quote("u1", "s1", "c1", { current: 20, target: 80 });

    expect(q.energyKwh).toBe(36);
    expect(q.estimatedCostPaise).toBe(36 * 1200);
    expect(q.estimatedMinutes).toBe(36);
    expect(q.bookingFeePaise).toBe(BOOKING_FEE_PAISE);
    expect(q.amountPaise).toBe(BOOKING_FEE_PAISE);
    expect(q.chargerId).toBe("EVS-000001-C1");
  });

  it("picks the fastest charger that fits the car when none is asked for", async () => {
    const { service, stations, cars } = makeService();
    stations.findApprovedById.mockResolvedValue(
      station([
        { type: "CCS2", powerKw: 30 },
        { type: "Type 2", powerKw: 150 },
        { type: "CCS2", powerKw: 120 },
      ]),
    );
    cars.findOwned.mockResolvedValue(car("CCS2"));

    const q = await service.quote("u1", "s1", "c1", { current: 20, target: 80 });
    expect(q.chargerIndex).toBe(2);
  });

  it("refuses a charger with the wrong connector, and one that does not exist", async () => {
    const { service, stations, cars } = makeService();
    stations.findApprovedById.mockResolvedValue(station([{ type: "CCS2" }, { type: "Type 2" }]));
    cars.findOwned.mockResolvedValue(car("CCS2"));

    await expectAppError(service.quote("u1", "s1", "c1", { current: 20, target: 80 }, 1), 400, BOOKING_MESSAGES.CONNECTOR_MISMATCH);
    await expectAppError(service.quote("u1", "s1", "c1", { current: 20, target: 80 }, 9), 400, BOOKING_MESSAGES.CHARGER_INVALID);
  });

  it.each([
    ["target below current", { current: 80, target: 20 }],
    ["target equal to current", { current: 50, target: 50 }],
    ["target above 100", { current: 20, target: 101 }],
    ["negative current", { current: -1, target: 50 }],
    ["not a number", { current: Number.NaN, target: 50 }],
  ])("rejects invalid battery levels (%s) before reading anything", async (_label, soc) => {
    const { service, stations } = makeService();
    await expectAppError(service.quote("u1", "s1", "c1", soc), 400, BOOKING_MESSAGES.SOC_INVALID);
    expect(stations.findApprovedById).not.toHaveBeenCalled();
  });

  it("answers 404 for a station that is not approved, and for another driver's car", async () => {
    const { service, stations, cars } = makeService();
    stations.findApprovedById.mockResolvedValue(null);
    await expectAppError(service.quote("u1", "s1", "c1", { current: 20, target: 80 }), 404);

    stations.findApprovedById.mockResolvedValue(station([{ type: "CCS2" }]));
    cars.findOwned.mockResolvedValue(null);
    await expectAppError(service.quote("u1", "s1", "c1", { current: 20, target: 80 }), 404);
  });

  it("asks for the battery size before quoting a car that has none", async () => {
    const { service, stations, cars } = makeService();
    stations.findApprovedById.mockResolvedValue(station([{ type: "CCS2" }]));
    cars.findOwned.mockResolvedValue({ ...car("CCS2"), batteryKwh: undefined });
    await expectAppError(service.quote("u1", "s1", "c1", { current: 20, target: 80 }), 400, BOOKING_MESSAGES.CAR_INCOMPLETE);
  });
});

describe("BookingService.book: slot rules and paying the booking fee", () => {
  // 2026-12-10 00:00 UTC is 05:30 in India. Slots are 06:00–21:00 IST, on the hour.
  const NOW = new Date("2026-12-10T00:00:00.000Z");
  const TEN_AM_IST = "2026-12-10T04:30:00.000Z";
  const soc = { current: 20, target: 80 };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["in the past", "2026-12-09T04:30:00.000Z", BOOKING_MESSAGES.SLOT_PAST],
    ["more than 14 days ahead", "2026-12-25T04:30:00.000Z", BOOKING_MESSAGES.SLOT_WINDOW],
    ["not on the hour", "2026-12-10T04:45:00.000Z", BOOKING_MESSAGES.SLOT_NOT_HOUR],
    ["outside opening hours (23:00 IST)", "2026-12-10T17:30:00.000Z", BOOKING_MESSAGES.SLOT_HOURS],
  ])("refuses a slot %s, and takes no money", async (_label, startsAt, message) => {
    const { service, wallet, bookings } = makeService();
    await expectAppError(service.book("u1", "s1", "c1", startsAt, soc), 400, message);
    expect(wallet.pay).not.toHaveBeenCalled();
    expect(bookings.create).not.toHaveBeenCalled();
  });

  it("takes only the booking fee, saves a pending booking that holds the slot, and tells the owner", async () => {
    const { service, stations, cars, wallet, bookings, notify } = makeService();
    const s = station([{ type: "CCS2", powerKw: 60 }]);
    stations.findApprovedById.mockResolvedValue(s);
    cars.findOwned.mockResolvedValue(car("CCS2", 60));
    bookings.create.mockImplementation(async (doc: unknown) => doc);

    const booking = await service.book("64b7f0c2a1b2c3d4e5f6a7b8", "s1", "c1", TEN_AM_IST, soc);

    expect(wallet.pay).toHaveBeenCalledWith("64b7f0c2a1b2c3d4e5f6a7b8", BOOKING_FEE_PAISE, expect.any(mongoose.Types.ObjectId));
    expect(booking).toMatchObject({
      status: "pending",
      holdsSlot: true,
      paymentStatus: "paid",
      amountPaise: BOOKING_FEE_PAISE,
      energyPaise: 0,
      energyKwh: 36,
      tariffPaisePerKwh: 1200,
      paymentTransactionId: "tx-pay",
    });
    expect(booking.endsAt.getTime() - booking.startsAt.getTime()).toBe(60 * 60 * 1000);
    expect(notify).toHaveBeenCalledWith(s.ownerId.toString(), expect.any(String), expect.stringContaining("EVS-000001-C1"));
  });

  it("keeps the booking and its fee when telling the owner fails (the fee is not refunded for a saved booking)", async () => {
    const { service, stations, cars, wallet, bookings, notify } = makeService();
    stations.findApprovedById.mockResolvedValue(station([{ type: "CCS2", powerKw: 60 }]));
    cars.findOwned.mockResolvedValue(car("CCS2", 60));
    bookings.create.mockImplementation(async (doc: unknown) => doc);
    notify.mockRejectedValue(new Error("notification service down"));

    const booking = await service.book("64b7f0c2a1b2c3d4e5f6a7b8", "s1", "c1", TEN_AM_IST, soc);

    expect(booking.status).toBe("pending");
    expect(wallet.refund).not.toHaveBeenCalled();
  });

  it("creates nothing when the wallet is short", async () => {
    const { service, stations, cars, wallet, bookings } = makeService();
    stations.findApprovedById.mockResolvedValue(station([{ type: "CCS2" }]));
    cars.findOwned.mockResolvedValue(car("CCS2"));
    wallet.pay.mockRejectedValue(new AppError("Not enough money", 400, ERROR_CODES.INSUFFICIENT_BALANCE));

    const error = await expectAppError(service.book("64b7f0c2a1b2c3d4e5f6a7b8", "s1", "c1", TEN_AM_IST, soc), 400);
    expect(error.code).toBe(ERROR_CODES.INSUFFICIENT_BALANCE);
    expect(bookings.create).not.toHaveBeenCalled();
  });

  it("gives the fee back and answers 409 when someone else took the slot first", async () => {
    const { service, stations, cars, wallet, bookings } = makeService();
    stations.findApprovedById.mockResolvedValue(station([{ type: "CCS2" }]));
    cars.findOwned.mockResolvedValue(car("CCS2"));
    bookings.create.mockRejectedValue(Object.assign(new Error("E11000 duplicate key"), { code: 11000 }));

    const error = await expectAppError(service.book("64b7f0c2a1b2c3d4e5f6a7b8", "s1", "c1", TEN_AM_IST, soc), 409, BOOKING_MESSAGES.SLOT_TAKEN);
    expect(error.code).toBe(ERROR_CODES.SLOT_TAKEN);
    expect(wallet.refund).toHaveBeenCalledWith("64b7f0c2a1b2c3d4e5f6a7b8", BOOKING_FEE_PAISE, expect.any(mongoose.Types.ObjectId));
  });

  it("gives the fee back and rethrows when saving fails for any other reason", async () => {
    const { service, stations, cars, wallet, bookings } = makeService();
    stations.findApprovedById.mockResolvedValue(station([{ type: "CCS2" }]));
    cars.findOwned.mockResolvedValue(car("CCS2"));
    bookings.create.mockRejectedValue(new Error("database is down"));

    await expect(service.book("64b7f0c2a1b2c3d4e5f6a7b8", "s1", "c1", TEN_AM_IST, soc)).rejects.toThrow("database is down");
    expect(wallet.refund).toHaveBeenCalledOnce();
  });
});

/** A booking that is charging now, booked at ₹12/kWh with the ₹30 fee paid. */
const ongoing = (over: Record<string, unknown> = {}) => ({
  _id: id(),
  userId: id(),
  ownerId: id(),
  stationId: id(),
  status: "ongoing",
  amountPaise: BOOKING_FEE_PAISE,
  bookingFeePaise: BOOKING_FEE_PAISE,
  energyPaise: 0,
  tariffPaisePerKwh: 1200,
  ...over,
});

describe("BookingService.finishSession: the charging amount", () => {
  it("asks the driver to pay the energy delivered at the booked tariff", async () => {
    const { service, bookings, wallet } = makeService();
    bookings.transition.mockImplementation(async (_id: unknown, _from: unknown, set: object) => ({ ...ongoing(), ...set }));

    const b = ongoing();
    await service.finishSession(b as never, 18.5);

    expect(bookings.transition).toHaveBeenCalledWith(b._id, ["ongoing"], {
      status: "awaiting_payment",
      consumedKwh: 18.5,
      consumedPaise: 18.5 * 1200,
      energyDuePaise: 18.5 * 1200,
    });
    // Nobody is paid until the driver pays.
    expect(wallet.earn).not.toHaveBeenCalled();
    expect(wallet.refund).not.toHaveBeenCalled();
  });

  it("rounds the energy to 0.01 kWh and the price to whole paise", async () => {
    const { service, bookings } = makeService();
    bookings.transition.mockResolvedValue({});
    await service.finishSession(ongoing({ tariffPaisePerKwh: 1199 }) as never, 10.006);
    // 10.01 kWh × 1199 = 12001.99 → 12002 paise
    expect(bookings.transition.mock.calls[0]![2]).toMatchObject({ consumedKwh: 10.01, consumedPaise: 12002, energyDuePaise: 12002 });
  });

  it("completes at once when no energy was delivered, and the station earns only the fee", async () => {
    const { service, bookings, wallet, commission } = makeService();
    commission.split.mockResolvedValue({ netPaise: BOOKING_FEE_PAISE, record: null, alreadyProcessed: false });
    const b = ongoing();
    bookings.transition.mockImplementation(async (_id: unknown, _from: unknown, set: object) => ({ ...b, ...set }));

    const done = await service.finishSession(b as never, 0);

    expect(done).toMatchObject({ status: "completed", consumedPaise: 0, ownerEarnedPaise: BOOKING_FEE_PAISE, paymentStatus: "paid" });
    expect(wallet.earn).toHaveBeenCalledWith(b.ownerId.toString(), BOOKING_FEE_PAISE, b._id);
  });

  it("refunds the unused part to an older booking that paid for energy up front", async () => {
    const { service, bookings, wallet, commission } = makeService();
    commission.split.mockResolvedValue({ netPaise: 0, record: null, alreadyProcessed: false });
    // Older booking: ₹300 paid up front for energy, no fee. 10 kWh × ₹12 = ₹120 used, so ₹180 comes back.
    const b = ongoing({ amountPaise: 30000, bookingFeePaise: undefined, energyPaise: undefined });
    bookings.transition.mockImplementation(async (_id: unknown, _from: unknown, set: object) => ({ ...b, ...set }));

    const done = await service.finishSession(b as never, 10);

    expect(done).toMatchObject({ status: "completed", refundedPaise: 18000, ownerEarnedPaise: 12000, paymentStatus: "partially_refunded" });
    expect(wallet.refund).toHaveBeenCalledWith(b.userId.toString(), 18000, b._id, expect.any(String));
  });

  it("does nothing when the session is no longer ongoing (completed twice)", async () => {
    const { service, bookings, wallet } = makeService();
    bookings.transition.mockResolvedValue(null);
    expect(await service.finishSession(ongoing() as never, 0)).toBeNull();
    expect(wallet.earn).not.toHaveBeenCalled();
    expect(wallet.refund).not.toHaveBeenCalled();
  });
});

describe("BookingService.payForEnergy: paying for the charge, once", () => {
  const awaiting = (over: Record<string, unknown> = {}) => ongoing({ status: "awaiting_payment", consumedKwh: 18.5, consumedPaise: 22200, energyDuePaise: 22200, ...over });

  it("takes the amount due from the wallet, completes the session, and pays the station the fee plus the energy", async () => {
    const { service, bookings, wallet, notify, commission } = makeService();
    commission.split.mockResolvedValue({ netPaise: 25200, record: null, alreadyProcessed: false });
    const b = awaiting();
    bookings.findOwned.mockResolvedValue(b);
    bookings.transition.mockImplementation(async (_id: unknown, _from: unknown, set: object) => ({ ...b, ...set }));

    const done = await service.payForEnergy(b.userId.toString(), b._id.toString());

    expect(wallet.pay).toHaveBeenCalledWith(b.userId.toString(), 22200, b._id, expect.stringContaining("18.5 kWh"));
    expect(bookings.transition).toHaveBeenCalledWith(b._id, ["awaiting_payment"], expect.objectContaining({ status: "completed", ownerEarnedPaise: 25200, paymentStatus: "paid" }));
    expect(done.status).toBe("completed");
    expect(wallet.earn).toHaveBeenCalledWith(b.ownerId.toString(), 25200, b._id);
    expect(notify).toHaveBeenCalledWith(b.ownerId.toString(), BOOKING_MESSAGES.NOTIFY_PAID_TITLE, expect.any(String));
  });

  it.each([["pending"], ["ongoing"], ["completed"], ["cancelled"]])("refuses to take money for a booking that is %s", async (status) => {
    const { service, bookings, wallet } = makeService();
    bookings.findOwned.mockResolvedValue(awaiting({ status }));
    await expectAppError(service.payForEnergy("u1", "b1"), 409, BOOKING_MESSAGES.NOT_AWAITING_PAYMENT);
    expect(wallet.pay).not.toHaveBeenCalled();
  });

  it("answers 404 for a booking that is not the driver's", async () => {
    const { service, bookings, wallet } = makeService();
    bookings.findOwned.mockResolvedValue(null);
    await expectAppError(service.payForEnergy("u1", "b1"), 404);
    expect(wallet.pay).not.toHaveBeenCalled();
  });

  it("gives the money back when a second payment races the first (no double charge)", async () => {
    const { service, bookings, wallet } = makeService();
    const b = awaiting();
    bookings.findOwned.mockResolvedValue(b);
    // The wallet was charged, but another request completed the booking first.
    bookings.transition.mockResolvedValue(null);

    await expectAppError(service.payForEnergy(b.userId.toString(), b._id.toString()), 409);
    expect(wallet.pay).toHaveBeenCalledOnce();
    expect(wallet.refund).toHaveBeenCalledWith(b.userId.toString(), 22200, b._id, expect.any(String));
    expect(wallet.earn).not.toHaveBeenCalled();
  });

  it("does not credit the owner again when the commission was already recorded for this booking", async () => {
    const { service, bookings, wallet, commission } = makeService();
    commission.split.mockResolvedValue({ netPaise: 0, record: null, alreadyProcessed: true });
    const b = awaiting();
    bookings.findOwned.mockResolvedValue(b);
    bookings.transition.mockImplementation(async (_id: unknown, _from: unknown, set: object) => ({ ...b, ...set }));

    await service.payForEnergy(b.userId.toString(), b._id.toString());
    expect(wallet.earn).not.toHaveBeenCalled();
  });

  it("credits the owner only the net after the platform commission", async () => {
    const { service, bookings, wallet, commission } = makeService();
    const recordId = id();
    commission.split.mockResolvedValue({ netPaise: 22680, record: { _id: recordId, commissionPercent: 10 }, alreadyProcessed: false });
    const b = awaiting();
    bookings.findOwned.mockResolvedValue(b);
    bookings.transition.mockImplementation(async (_id: unknown, _from: unknown, set: object) => ({ ...b, ...set }));

    await service.payForEnergy(b.userId.toString(), b._id.toString());
    expect(wallet.earn).toHaveBeenCalledWith(b.ownerId.toString(), 22680, b._id, expect.stringContaining("10% platform commission"));
    expect(commission.markCredited).toHaveBeenCalledWith(recordId, "tx-earn");
  });
});

describe("BookingService.close: refunds happen once", () => {
  it("refunds and records the refund when the booking was still open", async () => {
    const { service, bookings, wallet } = makeService();
    const b = ongoing({ status: "pending" });
    bookings.transition.mockImplementation(async (_id: unknown, _from: unknown, set: object) => ({ ...b, ...set }));

    const closed = await service.close(b as never, { status: "rejected", note: "No staff", from: ["pending"], refundPaise: BOOKING_FEE_PAISE, refundNote: "Refund" });

    expect(closed).toMatchObject({ status: "rejected", holdsSlot: false, paymentStatus: "refunded", refundedPaise: BOOKING_FEE_PAISE });
    expect(wallet.refund).toHaveBeenCalledWith(b.userId.toString(), BOOKING_FEE_PAISE, b._id, "Refund");
    expect(bookings.setRefundTransaction).toHaveBeenCalledWith(b._id, "tx-refund");
  });

  it("moves no money when someone else already changed the booking", async () => {
    const { service, bookings, wallet } = makeService();
    bookings.transition.mockResolvedValue(null);
    const closed = await service.close(ongoing({ status: "pending" }) as never, { status: "cancelled", note: "", from: ["pending"], refundPaise: BOOKING_FEE_PAISE, refundNote: "" });
    expect(closed).toBeNull();
    expect(wallet.refund).not.toHaveBeenCalled();
    expect(wallet.earn).not.toHaveBeenCalled();
  });

  it("pays a kept fee to the owner in full, with no commission, when a late cancellation is not approved", async () => {
    const { service, bookings, wallet, commission } = makeService();
    const b = ongoing({ status: "confirmed" });
    bookings.transition.mockImplementation(async (_id: unknown, _from: unknown, set: object) => ({ ...b, ...set }));

    await service.decideCancellation(b as never, "rejected");
    expect(wallet.refund).not.toHaveBeenCalled(); // no energy was prepaid, so nothing to give back
    expect(wallet.earn).toHaveBeenCalledWith(b.ownerId.toString(), BOOKING_FEE_PAISE, b._id);
    expect(commission.split).not.toHaveBeenCalled();
  });
});
