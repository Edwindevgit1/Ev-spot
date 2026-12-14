import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MapSearch } from "./MapSearch";

describe("MapSearch current location", () => {
  it("offers current location when typing with a known position", () => {
    const onSelect = vi.fn();
    render(<MapSearch onSelect={onSelect} currentPosition={[10, 76]} geoStatus="ready" />);
    const input = screen.getByLabelText("Search for a place");
    fireEvent.change(input, { target: { value: "cu" } });
    const option = screen.getByRole("button", { name: /current location/i });
    fireEvent.click(option);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ position: [10, 76] }));
  });

  it("explains when the position is not known yet", () => {
    render(<MapSearch onSelect={vi.fn()} currentPosition={null} geoStatus="locating" />);
    fireEvent.change(screen.getByLabelText("Search for a place"), { target: { value: "current location" } });
    expect(screen.getByRole("status").textContent).toMatch(/finding your location/i);
  });
});
