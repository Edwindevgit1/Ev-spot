import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listOwnerWalkIns } from "../services/ownerWalkIn.service";
import { usePendingWalkInCount } from "./usePendingWalkInCount";

vi.mock("../services/ownerWalkIn.service", () => ({ listOwnerWalkIns: vi.fn() }));

const row = (status: string) => ({ status }) as never;

describe("usePendingWalkInCount", () => {
  beforeEach(() => vi.clearAllMocks());

  it("counts only the walk-ins waiting for a charger reservation", async () => {
    vi.mocked(listOwnerWalkIns).mockResolvedValue([row("requested"), row("accepted"), row("requested"), row("completed")]);
    const { result } = renderHook(() => usePendingWalkInCount(true));
    await waitFor(() => expect(result.current).toBe(2));
  });

  it("shows 1 for a single new walk-in request", async () => {
    vi.mocked(listOwnerWalkIns).mockResolvedValue([row("requested")]);
    const { result } = renderHook(() => usePendingWalkInCount(true));
    await waitFor(() => expect(result.current).toBe(1));
  });

  it("counts zero when the load fails", async () => {
    vi.mocked(listOwnerWalkIns).mockImplementation(async () => {
      throw new Error("forbidden");
    });
    const { result } = renderHook(() => usePendingWalkInCount(true));
    await waitFor(() => expect(listOwnerWalkIns).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toBe(0);
  });

  it("does not load anything for non-owners", () => {
    const { result } = renderHook(() => usePendingWalkInCount(false));
    expect(listOwnerWalkIns).not.toHaveBeenCalled();
    expect(result.current).toBe(0);
  });
});
