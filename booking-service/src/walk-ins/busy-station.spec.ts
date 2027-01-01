import { describe, expect, it, vi } from "vitest";
import { WalkInsService } from "./walk-ins.service";

describe("a walk-in at a station the owner reports busy", () => {
  it("is refused, and nothing is saved", async () => {
    const walkInRepository = { create: vi.fn() };
    const stationClient = { findApprovedById: async () => ({ status: "busy" }) };
    const service = new WalkInsService(walkInRepository as never, {} as never, stationClient as never, {} as never, {} as never, {} as never, {} as never);
    await expect(service.request("driver", "station", "car")).rejects.toMatchObject({ message: expect.stringContaining("not taking walk-ins") });
    expect(walkInRepository.create).not.toHaveBeenCalled();
  });
});
