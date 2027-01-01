import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StationForm } from "./StationForm";

const updateMyStation = vi.hoisted(() => vi.fn(async () => ({ id: "s" })));
vi.mock("../services/station.service", () => ({ updateMyStation, addMyStation: vi.fn(), CONNECTOR_TYPES: ["CCS2"] }));
vi.mock("./LocationPicker", () => ({ default: () => null }));
vi.mock("../../booking/services/ownerBooking.service", () => ({
  getOwnerBookings: async () => [
    { stationId: "s", status: "confirmed", endsAt: "2999-01-01T00:00:00.000Z" },
    { stationId: "s", status: "completed", endsAt: "2999-01-01T00:00:00.000Z" },
    { stationId: "other", status: "pending", endsAt: "2999-01-01T00:00:00.000Z" },
  ],
}));

const station = {
  id: "s",
  name: "Hub",
  address: "MG Road, Kochi",
  latitude: 9.9,
  longitude: 76.2,
  status: "available",
  providerType: "house_owner",
  tariffPaisePerKwh: 1000,
  connectors: [{ type: "CCS2" }],
};

describe("setting a station offline", () => {
  beforeEach(() => updateMyStation.mockClear());

  it("says what will be cancelled, and saves only after a yes", async () => {
    render(<StationForm station={station as never} onSaved={() => {}} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "offline" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/^1 upcoming booking will be cancelled and refunded\./)).toBeTruthy();
    expect(updateMyStation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Go offline" }));
    await waitFor(() => expect(updateMyStation).toHaveBeenCalledWith("s", expect.objectContaining({ status: "offline" })));
  });

  it("asks nothing when the status stays as it is", async () => {
    render(<StationForm station={station as never} onSaved={() => {}} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateMyStation).toHaveBeenCalled());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
