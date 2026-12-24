import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { announceLiveNotification } from "../../../utils/liveEvents";
import { PaymentRequests } from "./PaymentRequests";

const api = vi.hoisted(() => ({ bookings: vi.fn(), walkIns: vi.fn(), payBooking: vi.fn(), payWalkIn: vi.fn() }));
vi.mock("../../booking/services/booking.service", () => ({ getBookings: api.bookings, payBooking: api.payBooking }));
vi.mock("../../walkin/services/walkIn.service", () => ({ listWalkIns: api.walkIns, payWalkIn: api.payWalkIn }));
vi.mock("../../../lib/notify", () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const due = { status: "unpaid", amountDuePaise: 15_000 };
const booking = { id: "b1", status: "awaiting_payment", stationName: "Marine Charger", reference: "BKG-1", carLabel: "Nexon", payment: due };
const walkIn = { id: "w1", status: "awaiting_payment", stationName: "Fort Charger", carLabel: "Nexon", payment: due };
const onSettled = vi.fn();
const show = (balancePaise = 50_000) =>
  render(
    <MemoryRouter>
      <PaymentRequests balancePaise={balancePaise} onSettled={onSettled} />
    </MemoryRouter>,
  );
const card = () => screen.findByRole("region", { name: "Payment requests" });
const row = (station: string) => screen.getByText(station).closest("li")!;

describe("payment requests in the driver's wallet", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.bookings.mockResolvedValue([booking, { ...booking, id: "b2", status: "completed", stationName: "Paid Charger" }]);
    api.walkIns.mockResolvedValue([walkIn]);
    api.payBooking.mockResolvedValue({ id: "b1" });
    api.payWalkIn.mockResolvedValue({ id: "w1" });
  });

  it("lists what is due on bookings and walk-ins, and pays each from the wallet", async () => {
    show();
    expect(await card()).toHaveTextContent("Marine Charger");
    expect(await card()).toHaveTextContent("Fort Charger");
    expect(await card()).not.toHaveTextContent("Paid Charger");

    fireEvent.click(within(row("Marine Charger")).getByRole("button", { name: "Pay ₹150.00 from wallet" }));
    await waitFor(() => expect(screen.queryByText("Marine Charger")).not.toBeInTheDocument());
    expect(api.payBooking).toHaveBeenCalledWith("b1", 15_000);
    expect(onSettled).toHaveBeenCalled();

    fireEvent.click(within(row("Fort Charger")).getByRole("button", { name: "Pay ₹150.00 from wallet" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Payment requests" })).not.toBeInTheDocument());
    expect(api.payWalkIn).toHaveBeenCalledWith("w1", 15_000);
  });

  it("cannot be paid with too little in the wallet", async () => {
    show(1_000);
    await card();
    expect(within(row("Marine Charger")).getByRole("button", { name: "Pay ₹150.00 from wallet" })).toBeDisabled();
  });

  it("is not there when nothing is due, and appears when a notice says something is", async () => {
    api.bookings.mockResolvedValue([]);
    api.walkIns.mockResolvedValue([]);
    show();
    await waitFor(() => expect(api.walkIns).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Payment requests" })).not.toBeInTheDocument();

    api.bookings.mockResolvedValue([booking]);
    announceLiveNotification({ title: "Payment requested", createdAt: new Date().toISOString() });
    expect(await card()).toHaveTextContent("Marine Charger");
  });
});
