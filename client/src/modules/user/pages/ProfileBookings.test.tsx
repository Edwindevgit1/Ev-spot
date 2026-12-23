import { configureStore } from "@reduxjs/toolkit";
import { render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import authReducer, { setCredentials } from "../../../redux/authSlice";
import type { Booking } from "../../booking/services/booking.service";
import Profile from "./Profile";

const { booking } = vi.hoisted(() => ({
  booking: {
    id: "64b7f0c2a1b2c3d4e5f6a7b9",
    reference: "BKG-653FA035",
    stationId: "s1",
    stationName: "Owner Seed City Hub",
    carLabel: "BMW · KL 08",
    chargerId: "EVS-910001-C1",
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
}));

vi.mock("../../booking/services/booking.service", async (orig) => ({
  ...(await orig<typeof import("../../booking/services/booking.service")>()),
  getBookings: vi.fn().mockResolvedValue([booking]),
}));
vi.mock("../../walkin/services/walkIn.service", () => ({ listWalkIns: vi.fn().mockResolvedValue([]) }));
vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));
vi.mock("../../wallet/services/wallet.service", () => ({ getWallet: vi.fn().mockResolvedValue({ balancePaise: 50000 }) }));

describe("profile bookings tab", () => {
  it("shows the awaiting-payment booking inside the profile's bookings tab", async () => {
    const store = configureStore({ reducer: { auth: authReducer } });
    store.dispatch(setCredentials({ user: { id: "u1", name: "Asha", email: "a@example.test", role: "user", hasPassword: true } }));
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={["/profile/bookings"]}>
          <Routes>
            <Route path="/profile/bookings" element={<Profile initialSection="bookings" />} />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );
    await waitFor(() => expect(screen.getByText("Owner Seed City Hub")).toBeTruthy());
    expect(screen.getByRole("button", { name: /Pay ₹130.00 from wallet/ })).toBeTruthy();
  });
});
