import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AxiosError } from "axios";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Booking } from "../services/booking.service";
import { MyBookings } from "./MyBookings";

const { base, notifyMock, getBookings, payBooking } = vi.hoisted(() => ({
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
  } as Booking,
  notifyMock: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  getBookings: vi.fn(),
  payBooking: vi.fn(),
}));

vi.mock("../../../lib/notify", () => ({ notify: notifyMock }));
vi.mock("../services/booking.service", async (orig) => ({ ...(await orig<typeof import("../services/booking.service")>()), getBookings, payBooking, cancelBooking: vi.fn() }));
vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));
vi.mock("../../wallet/services/wallet.service", () => ({ getWallet: vi.fn().mockResolvedValue({ balancePaise: 50000 }) }));

const amountChanged = () => new AxiosError("conflict", "ERR_BAD_REQUEST", undefined, undefined, { status: 409, data: { message: "The amount due has changed.", code: "AMOUNT_CHANGED" } } as never);
const show = () =>
  render(
    <MemoryRouter>
      <MyBookings />
    </MemoryRouter>,
  );

describe("driver's bookings: confirming the amount (Phase 7e)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getBookings.mockResolvedValue([base]);
  });

  it("pays with the amount the button showed", async () => {
    payBooking.mockResolvedValue({ ...base, status: "completed" });
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹130.00 from wallet/ }));
    await waitFor(() => expect(payBooking).toHaveBeenCalledWith(base.id, 13000));
  });

  it("when the station has corrected the energy, takes nothing, says so, and shows the new amount", async () => {
    payBooking.mockRejectedValue(amountChanged());
    getBookings.mockResolvedValueOnce([base]).mockResolvedValue([{ ...base, consumedKwh: 15, consumedPaise: 15000, energyDuePaise: 15000 }]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹130.00 from wallet/ }));
    await waitFor(() => expect(notifyMock.error).toHaveBeenCalledWith(expect.stringContaining("amount has changed")));
    expect(await screen.findByRole("button", { name: /Pay ₹150.00 from wallet/ })).toBeTruthy();
    expect(getBookings).toHaveBeenCalledTimes(2);
  });

  it("shows a written-off booking clearly, with no pay button", async () => {
    getBookings.mockResolvedValue([{ ...base, status: "written_off", energyDuePaise: undefined, statusNote: "EV Spot support closed this payment. Nothing more is due." }]);
    show();
    await waitFor(() => expect(screen.getByText("Owner Seed City Hub")).toBeTruthy());
    expect(screen.getByText("Closed by support")).toBeTruthy();
    expect(screen.getByText(/Nothing more is due/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /from wallet/ })).toBeNull();
  });

  it("does not break on a status it has never heard of", async () => {
    getBookings.mockResolvedValue([{ ...base, status: "something_new" as Booking["status"] }]);
    show();
    await waitFor(() => expect(screen.getByText("Owner Seed City Hub")).toBeTruthy());
    expect(screen.getByText("something_new")).toBeTruthy();
  });
});
