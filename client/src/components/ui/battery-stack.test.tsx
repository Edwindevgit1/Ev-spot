import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BatteryStack } from "./battery-stack";

describe("BatteryStack", () => {
  it("goes from booked, to charging, to charged", () => {
    const { rerender } = render(<BatteryStack stage="booked" from={20} to={80} />);
    expect(screen.getByRole("img")).toHaveAccessibleName("Battery at 20 percent. Booked to charge to 80%.");
    rerender(<BatteryStack stage="charging" from={20} to={80} />);
    expect(screen.getByRole("img")).toHaveAccessibleName("Battery at 20 percent. Charging to 80%.");
    rerender(<BatteryStack stage="charged" from={20} to={80} level={65} />);
    expect(screen.getByRole("img")).toHaveAccessibleName("Battery at 65 percent. Charged.");
  });

  it("shows no level before one is entered", () => {
    render(<BatteryStack stage="booked" />);
    expect(screen.getByRole("img")).toHaveAccessibleName("Battery level not entered. Level is entered when charging starts.");
  });
});
