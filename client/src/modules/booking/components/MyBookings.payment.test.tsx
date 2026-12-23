import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AxiosError } from "axios";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Booking } from "../services/booking.service";
import { MyBookings } from "./MyBookings";

const { base, notifyMock, getBookings, payBooking, getWallet } = vi.hoisted(() => ({
  base: {
    id: "64b7f0c2a1b2c3d4e5f6a7b9",
    reference: "BKG-653FA035",
    stationId: "s1",
    stationName: "Owner Seed City Hub",
    carLabel: "BMW · KL 08",
    chargerId: "EVS-910001-C1",
    chargerType: "DC",
    startsAt: "2026-12-09T03:30:00.000Z",
    endsAt: "2026-12-09T04:30:00.000Z",
    bookedAt: "2026-12-08T10:00:00.000Z",
    energyKwh: 13,
    tariffPaisePerKwh: 1000,
    bookingFeePaise: 3000,
    estimatedCostPaise: 13000,
    amountPaise: 3000,
    consumedKwh: 13,
    consumedPaise: 13000,
    energyDuePaise: 13000,
    refundedPaise: 0,
    paymentStatus: "paid",
    status: "awaiting_payment",
    freeCancelUntil: "2026-12-09T00:30:00.000Z",
    payment: { status: "unpaid", amountDuePaise: 13000, amountPaidPaise: 0, revision: 0, amountBasis: "owner_entered" },
    charging: { state: "finished", estimate: { startSocPercent: 10, targetSocPercent: 80, energyKwh: 13, source: "booking_request_estimate" }, delivered: { energyKwh: 13, source: "owner_entered" } },
  } as Booking,
  notifyMock: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  getBookings: vi.fn(),
  payBooking: vi.fn(),
  getWallet: vi.fn(),
}));

vi.mock("../../../lib/notify", () => ({ notify: notifyMock }));
vi.mock("../services/booking.service", async (orig) => ({ ...(await orig<typeof import("../services/booking.service")>()), getBookings, payBooking, cancelBooking: vi.fn() }));
vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));
vi.mock("../../wallet/services/wallet.service", () => ({ getWallet }));

const apiError = (status: number, code: string, message: string) => new AxiosError(message, "ERR_BAD_REQUEST", undefined, undefined, { status, data: { message, code } } as never);
const show = () =>
  render(
    <MemoryRouter>
      <MyBookings />
    </MemoryRouter>,
  );
const withPayment = (p: Partial<NonNullable<Booking["payment"]>>, o: Partial<Booking> = {}): Booking => ({ ...base, ...o, payment: { ...base.payment!, ...p } as Booking["payment"] });

describe("driver's bookings: the payment block (Phase 7d)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getWallet.mockResolvedValue({ balancePaise: 50_000 });
    getBookings.mockResolvedValue([base]);
  });

  it("sends the displayed amount and shows success only after the server confirms", async () => {
    let resolve!: (b: Booking) => void;
    payBooking.mockReturnValue(new Promise<Booking>((r) => (resolve = r)));
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹130.00 from wallet/ }));
    await waitFor(() => expect(payBooking).toHaveBeenCalledWith(base.id, 13000));
    expect(notifyMock.success).not.toHaveBeenCalled();
    resolve(withPayment({ status: "paid", amountDuePaise: 0, amountPaidPaise: 13000 }, { status: "completed" }));
    await waitFor(() => expect(notifyMock.success).toHaveBeenCalledTimes(1));
  });

  it("repeated clicks send one payment", async () => {
    payBooking.mockReturnValue(new Promise(() => undefined));
    show();
    const button = await screen.findByRole("button", { name: /Pay ₹130.00 from wallet/ });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(payBooking).toHaveBeenCalledTimes(1);
  });

  it("AMOUNT_CHANGED: no retry, a refresh, an explanation, and the new amount offered", async () => {
    payBooking.mockRejectedValue(apiError(409, "AMOUNT_CHANGED", "changed"));
    getBookings.mockResolvedValueOnce([base]).mockResolvedValue([withPayment({ amountDuePaise: 15000, revision: 1 }, { energyDuePaise: 15000, consumedKwh: 15, consumedPaise: 15000 })]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹130.00 from wallet/ }));
    expect(await screen.findByRole("button", { name: /Pay ₹150.00 from wallet/ })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/changed from ₹130.00 to ₹150.00. Nothing was taken/);
    expect(payBooking).toHaveBeenCalledTimes(1);
  });

  it("insufficient funds: the error and the wallet link", async () => {
    payBooking.mockRejectedValue(apiError(400, "INSUFFICIENT_BALANCE", "Your wallet balance is too low."));
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹130.00 from wallet/ }));
    expect(await screen.findByRole("link", { name: "Add money" })).toBeTruthy();
    expect(notifyMock.success).not.toHaveBeenCalled();
  });

  it.each([
    ["processing", withPayment({ status: "processing" })],
    ["paid", withPayment({ status: "paid", amountDuePaise: 0, amountPaidPaise: 13000 }, { status: "completed" })],
    ["written off", withPayment({ status: "written_off", amountDuePaise: 0, amountWrittenOffPaise: 13000 }, { status: "written_off" })],
    ["not due", withPayment({ status: "not_due", amountDuePaise: 0 }, { status: "ongoing", energyDuePaise: undefined })],
    ["an unknown status", withPayment({ status: "mystery" })],
  ])("%s: there is no Pay button", async (_n, b) => {
    getBookings.mockResolvedValue([b]);
    show();
    await screen.findByText("Owner Seed City Hub");
    expect(screen.queryByRole("button", { name: /Pay ₹/ })).toBeNull();
  });

  it("labels a booking's estimate as from the booking request, never as the station's", async () => {
    show();
    await screen.findByText("Owner Seed City Hub");
    expect(screen.getByTestId("estimate-source").textContent).toBe("From your booking request.");
    expect(screen.getByTestId("charging-info").textContent).toMatch(/Energy delivered: 13 kWh/);
  });

  it("a booking that has not started shows that charging has not started, with no figures", async () => {
    getBookings.mockResolvedValue([
      {
        ...base,
        status: "confirmed",
        energyDuePaise: undefined,
        consumedKwh: undefined,
        consumedPaise: undefined,
        payment: { ...base.payment!, status: "not_due", amountDuePaise: 0 },
        charging: { state: "not_started" },
      } as Booking,
    ]);
    show();
    await screen.findByText("Owner Seed City Hub");
    expect(screen.getByTestId("charging-info").textContent).toMatch(/Charging has not started/);
    expect(screen.getByTestId("charging-info").textContent).not.toMatch(/kWh/);
  });

  it.each([
    ["it was written off", "This booking is not awaiting payment.", withPayment({ status: "written_off", amountDuePaise: 0, amountWrittenOffPaise: 13000 }, { status: "written_off" })],
    ["another payment holds it", "This booking is not awaiting payment.", withPayment({ status: "processing" })],
  ])("a stale card refused because %s is read again, and Pay is gone without a retry", async (_n, message, now) => {
    payBooking.mockRejectedValue(apiError(409, "VALIDATION", message));
    getBookings.mockResolvedValueOnce([base]).mockResolvedValue([now]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹130.00 from wallet/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Pay ₹/ })).toBeNull());
    expect(notifyMock.error).toHaveBeenCalledWith(message);
    expect(payBooking).toHaveBeenCalledTimes(1);
  });

  it("a written-off booking is labelled as closed by support, not as cancelled", async () => {
    getBookings.mockResolvedValue([withPayment({ status: "written_off", amountDuePaise: 0 }, { status: "written_off", statusNote: "EV Spot support closed this payment." })]);
    show();
    expect(await screen.findByText("Closed by support:")).toBeTruthy();
    expect(screen.queryByText("Cancelled:")).toBeNull();
  });
});
