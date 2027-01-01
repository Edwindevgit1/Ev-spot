import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTakenStarts, rescheduleBooking, type Booking } from "../services/booking.service";
import { addDaysIst, istMs, todayIst } from "../constants/slots";
import { RescheduleDialog } from "./RescheduleDialog";

vi.mock("../services/booking.service", () => ({ getTakenStarts: vi.fn(), rescheduleBooking: vi.fn() }));

const tomorrow = addDaysIst(todayIst(), 1);
const at = (hour: number) => new Date(istMs(tomorrow, hour)).toISOString();
const booking = { id: "b1", stationId: "s1", chargerIndex: 0, startsAt: at(10) } as Booking;

describe("RescheduleDialog", () => {
  beforeEach(() => {
    vi.mocked(getTakenStarts).mockResolvedValue({ starts: [at(12)] });
    vi.mocked(rescheduleBooking).mockResolvedValue(booking);
  });

  it("offers only slots nobody else has, and moves the booking to the chosen one", async () => {
    const onRescheduled = vi.fn();
    render(<RescheduleDialog booking={booking} onClose={vi.fn()} onRescheduled={onRescheduled} />);

    fireEvent.change(screen.getByLabelText("New day"), { target: { value: tomorrow } });
    fireEvent.click(await screen.findByRole("button", { name: "14:00" }));
    expect(screen.queryByRole("button", { name: "12:00" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Move booking" }));

    await waitFor(() => expect(onRescheduled).toHaveBeenCalledWith(booking));
    expect(rescheduleBooking).toHaveBeenCalledWith("b1", at(14));
  });
});
