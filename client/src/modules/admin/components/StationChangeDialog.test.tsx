import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StationChangeDialog } from "./StationChangeDialog";

const { decide } = vi.hoisted(() => ({ decide: vi.fn() }));
vi.mock("../services/admin.service", () => ({ decideStationChange: decide }));
vi.mock("../../station/components/StationLocationMap", () => ({ default: ({ position, requested }: { position: number[]; requested: number[] }) => <p>{`map ${position} to ${requested}`}</p> }));

const station = {
  id: "st1",
  name: "Hub One",
  address: "1 Main Road",
  latitude: 9.98,
  longitude: 76.27,
  owner: { name: "Owner One" },
  pendingChange: { name: "Hub Two", submittedAt: "2026-12-27T05:00:00.000Z" },
} as never;

const open = () => render(<StationChangeDialog station={station} onDecided={vi.fn()} onClose={vi.fn()} />);

describe("requested station changes", () => {
  it("shows only what differs, old beside new", () => {
    open();
    expect(screen.getByRole("row", { name: /Station name Hub One Hub Two/ })).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /Address/ })).not.toBeInTheDocument();
  });

  it("shows both coordinates and a map of the move, even when only the longitude changed", async () => {
    const moved = { ...(station as object), pendingChange: { longitude: 76.3, submittedAt: "2026-12-27T05:00:00.000Z" } } as never;
    render(<StationChangeDialog station={moved} onDecided={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("row", { name: /Latitude 9.98 Unchanged/ })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Longitude 76.27 76.3/ })).toBeInTheDocument();
    expect(await screen.findByText("map 9.98,76.27 to 9.98,76.3")).toBeInTheDocument();
  });

  it("approves the change that was shown", async () => {
    decide.mockResolvedValue(station);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Approve changes" }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith("st1", "approved", "2026-12-27T05:00:00.000Z", undefined));
  });

  it("asks for a note before rejecting", async () => {
    decide.mockResolvedValue(station);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Reject changes" }));
    expect(screen.getByRole("button", { name: "Confirm rejection" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Wrong name" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm rejection" }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith("st1", "rejected", "2026-12-27T05:00:00.000Z", "Wrong name"));
  });
});
