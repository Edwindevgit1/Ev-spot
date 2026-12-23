/* Which owners are live, and what may be said about it while the payment service is down. */
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceUnavailableError } from "../../shared/clients/operationClient.js";
import { OwnerAccess } from "./ownerAccess.js";
import type { ILiveOwner } from "./payment.types.js";

const MINUTE = 60_000;
const owner = (expiresIn: number | null): ILiveOwner => ({ ownerId: new mongoose.Types.ObjectId(), expiresAt: expiresIn === null ? null : new Date(Date.now() + expiresIn) });
const down = () => new ServiceUnavailableError("payment", "TimeoutError");

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function make(owners: ILiveOwner[]) {
  const payments = { liveOwners: vi.fn().mockResolvedValue(owners), ownerHasLiveSubscription: vi.fn().mockResolvedValue(true) };
  return { payments, access: new OwnerAccess(payments) };
}

describe("OwnerAccess", () => {
  it("asks each time, so a plan that ended is gone at once", async () => {
    const [a, b] = [owner(null), owner(MINUTE)];
    const { payments, access } = make([a, b]);
    expect(await access.liveOwnerIds()).toEqual([a.ownerId, b.ownerId]);
    payments.liveOwners.mockResolvedValue([a]);
    expect(await access.liveOwnerIds()).toEqual([a.ownerId]);
  });

  it("uses the last answer while the service is down, less the plans that ended since, and not for long", async () => {
    const [runs, ends] = [owner(null), owner(2 * MINUTE)];
    const { payments, access } = make([runs, ends]);
    await access.liveOwnerIds();
    payments.liveOwners.mockRejectedValue(down());
    expect(await access.liveOwnerIds()).toHaveLength(2);
    vi.advanceTimersByTime(3 * MINUTE);
    expect(await access.liveOwnerIds()).toEqual([runs.ownerId]);
    vi.advanceTimersByTime(8 * MINUTE);
    await expect(access.liveOwnerIds()).rejects.toThrow(ServiceUnavailableError);
  });

  it("has nothing to say before the first answer, and never answers a booking from memory", async () => {
    const { payments, access } = make([]);
    payments.liveOwners.mockRejectedValue(down());
    await expect(access.liveOwnerIds()).rejects.toThrow(ServiceUnavailableError);
    payments.ownerHasLiveSubscription.mockRejectedValue(down());
    await expect(access.isLive("x")).rejects.toThrow(ServiceUnavailableError);
  });
});
