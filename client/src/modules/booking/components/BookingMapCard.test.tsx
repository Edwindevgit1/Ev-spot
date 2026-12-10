import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { Booking } from "../services/booking.service";
import { BookingMapCard } from "./BookingMapCard";

vi.mock("../../wallet/services/wallet.service", () => ({
  formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}`,
}));

describe("booking on the map", () => {
  it("shows the payment due, with the pay button, while the owner waits for payment", () => {
    const b = { id: "b1", stationName: "Owner Seed City Hub", chargerId: "EVS-910001-C1", status: "awaiting_payment", consumedKwh: 13, consumedPaise: 13000, energyDuePaise: 13000 } as Booking;
    render(
      <MemoryRouter>
        <BookingMapCard booking={b} onPay={async () => {}} onRefresh={() => {}} onDismiss={() => {}} balancePaise={50000} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: /Pay ₹130.00 from wallet/ })).toBeTruthy();
  });
});
