import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StationCard } from "./StationCard";

const card = (status: "available" | "busy" | "offline") =>
  render(<StationCard station={{ id: "s", name: "Hub", position: [9.9, 76.2], status } as never} directionsUrl="#" onClose={() => {}} onBook={() => {}} onWalk={() => {}} />);

describe("an offline station's card", () => {
  it("offers no booking or walk-in, and says why", () => {
    card("offline");
    expect(screen.getByText("This station is offline.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Book a slot|Walk here/ })).toBeNull();
  });

  it("offers booking but no walk-in while busy", () => {
    card("busy");
    expect(screen.getByRole("button", { name: "Book a slot" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Walk here" })).toBeNull();
    expect(screen.getByText("Walk-ins are closed while this station is busy.")).toBeTruthy();
  });

  it("offers both when it is available", () => {
    card("available");
    expect(screen.getByRole("button", { name: "Book a slot" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Walk here" })).toBeTruthy();
  });
});
