import { describe, expect, it } from "vitest";
import { driverNote } from "./statusNote";

describe("driverNote", () => {
  it("says you for the driver's own cancellation, and leaves other notes alone", () => {
    expect(driverNote("Cancelled by the driver.")).toBe("Cancelled by you.");
    expect(driverNote("Cancelled by the station: charger broken")).toBe("Cancelled by the station: charger broken");
  });
});
