import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { announceLiveNotification } from "../../../utils/liveEvents";
import { getOwnerBookings, type OwnerBookingRow } from "../services/ownerBooking.service";
import { usePendingBookingCount } from "./usePendingBookingCount";

vi.mock("../services/ownerBooking.service", () => ({ getOwnerBookings: vi.fn() }));

const row = (status: string) => ({ status }) as unknown as OwnerBookingRow;

beforeEach(() => vi.clearAllMocks());

describe("usePendingBookingCount", () => {
  it("counts only the bookings waiting for the owner", async () => {
    vi.mocked(getOwnerBookings).mockResolvedValue([row("pending"), row("confirmed"), row("pending"), row("completed")]);
    const { result } = renderHook(() => usePendingBookingCount(true));
    await waitFor(() => expect(result.current).toBe(2));
  });

  it("shows 1 for a single new booking", async () => {
    vi.mocked(getOwnerBookings).mockResolvedValue([row("pending")]);
    const { result } = renderHook(() => usePendingBookingCount(true));
    await waitFor(() => expect(result.current).toBe(1));
  });

  it("counts zero when the load fails", async () => {
    vi.mocked(getOwnerBookings).mockImplementation(async () => {
      throw new Error("forbidden");
    });
    const { result } = renderHook(() => usePendingBookingCount(true));
    await waitFor(() => expect(getOwnerBookings).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(0);
  });

  it("does not load anything for non-owners", () => {
    const { result } = renderHook(() => usePendingBookingCount(false));
    expect(getOwnerBookings).not.toHaveBeenCalled();
    expect(result.current).toBe(0);
  });

  it("counts again at once when a notice arrives, and stops listening once unmounted", async () => {
    vi.mocked(getOwnerBookings).mockResolvedValue([row("pending")]);
    const { result, unmount } = renderHook(() => usePendingBookingCount(true));
    await waitFor(() => expect(result.current).toBe(1));
    vi.mocked(getOwnerBookings).mockResolvedValue([row("pending"), row("pending")]);
    act(() => announceLiveNotification({ title: "New booking request", createdAt: new Date().toISOString() }));
    await waitFor(() => expect(result.current).toBe(2));
    unmount();
    const calls = vi.mocked(getOwnerBookings).mock.calls.length;
    announceLiveNotification({ title: "x", createdAt: new Date().toISOString() });
    expect(getOwnerBookings).toHaveBeenCalledTimes(calls);
  });
});
