import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { Booking } from "../services/booking.service";
import { BookingMapCard } from "./BookingMapCard";

vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));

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

  const card = (status: string) =>
    render(
      <MemoryRouter>
        <BookingMapCard
          booking={{ id: "b1", stationName: "City Hub", status, startsAt: "2026-12-25T05:00:00.000Z" } as Booking}
          onPay={async () => {}}
          onRefresh={() => {}}
          onDismiss={() => {}}
          balancePaise={0}
        />
      </MemoryRouter>,
    );

  it("offers a message to the station once the owner has accepted", () => {
    card("confirmed");
    expect(screen.getByRole("link", { name: "Message station" })).toHaveAttribute("href", "/messages?kind=booking&session=b1");
  });

  const upcoming = (status: string, startsIn: number) => {
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    const b = {
      id: "b1",
      stationName: "City Hub",
      status,
      chargerIndex: 0,
      startsAt: at(startsIn),
      cancellableUntil: at(startsIn + 1),
      freeCancelUntil: at(startsIn - 2),
      rescheduleUntil: at(startsIn - 2),
    } as Booking;
    render(
      <MemoryRouter>
        <BookingMapCard booking={b} onPay={async () => {}} onRefresh={() => {}} onDismiss={() => {}} balancePaise={0} />
      </MemoryRouter>,
    );
  };

  it("lets the driver reschedule or cancel a booking the station has not confirmed", () => {
    upcoming("pending", 24);
    expect(screen.getByRole("button", { name: "Reschedule" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel booking" })).toBeTruthy();
  });

  it("still offers cancel when the slot booked is already running and unconfirmed", () => {
    upcoming("pending", -0.5);
    expect(screen.getByRole("button", { name: "Cancel booking" })).toBeTruthy();
  });

  it("offers no cancel once the station has confirmed", () => {
    upcoming("confirmed", 24);
    expect(screen.queryByRole("button", { name: "Cancel booking" })).toBeNull();
    expect(screen.getByText(/only the station can cancel it/)).toBeTruthy();
  });

  it.each(["completed", "rejected", "cancelled"])("offers no message once the booking is %s", (status) => {
    card(status);
    expect(screen.queryByRole("link", { name: "Message station" })).toBeNull();
  });
});
