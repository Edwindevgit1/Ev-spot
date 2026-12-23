/* Rules that need no database: the month, and who may pay for one. */
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { addMonth } from "../services/subscription/addMonth";
import { SubscriptionService } from "../services/subscription/subscription.service";

const id = () => new mongoose.Types.ObjectId();
const DAY_MS = 24 * 60 * 60 * 1000;

describe("addMonth: subscription expiry", () => {
  it("clamps to the last day of February in a leap year", () => {
    expect(addMonth(new Date("2028-01-31T00:00:00Z")).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(addMonth(new Date("2028-01-29T00:00:00Z")).toISOString()).toBe("2028-02-29T00:00:00.000Z");
  });

  it("clamps the 31st to the 30th in a 30-day month", () => {
    expect(addMonth(new Date("2026-03-31T08:00:00Z")).toISOString()).toBe("2026-04-30T08:00:00.000Z");
  });

  it("keeps the time of day, and does not change the date it was given", () => {
    const start = new Date("2026-06-15T13:45:30.123Z");
    expect(addMonth(start).toISOString()).toBe("2026-07-15T13:45:30.123Z");
    expect(start.toISOString()).toBe("2026-06-15T13:45:30.123Z");
  });

  it("does not drift: a month after a clamped date stays on that day", () => {
    const feb = addMonth(new Date("2026-01-31T00:00:00Z"));
    expect(addMonth(feb).toISOString()).toBe("2026-03-28T00:00:00.000Z");
  });
});

describe("SubscriptionService: who may pay for a month", () => {
  const NOW = new Date("2026-12-10T00:00:00.000Z");
  const ownerId = id().toString();

  function make() {
    const repo = { expireLapsedFixed: vi.fn(), markRenewalDue: vi.fn(), findByStatus: vi.fn() };
    const findOwner = vi.fn().mockResolvedValue({ role: "owner", ownerStatus: "approved", blocked: false });
    const service = new SubscriptionService(repo as never, vi.fn(), { find: findOwner } as never, {} as never);
    return { service, repo, findOwner };
  }
  const activeFixed = (expiresInDays: number) => ({
    _id: id(),
    ownerId: new mongoose.Types.ObjectId(ownerId),
    planType: "fixed",
    status: "active",
    expiryDate: new Date(NOW.getTime() + expiresInDays * DAY_MS),
    pricing: { monthlyAmountPaise: 49_900 },
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("expires lapsed plans and flags those due within 7 days before deciding", async () => {
    const { service, repo } = make();
    repo.findByStatus.mockResolvedValue(activeFixed(3));
    await service.renewable(ownerId);
    expect(repo.expireLapsedFixed).toHaveBeenCalledWith(NOW);
    expect(repo.markRenewalDue).toHaveBeenCalledWith(NOW, new Date(NOW.getTime() + 7 * DAY_MS));
  });

  it("allows a renewal in the last 7 days, at the owner's agreed price", async () => {
    const { service, repo } = make();
    const active = activeFixed(7);
    repo.findByStatus.mockResolvedValue(active);
    expect(await service.renewable(ownerId)).toMatchObject({ _id: active._id, expiryDate: active.expiryDate, pricing: { monthlyAmountPaise: 49_900 } });
  });

  it("refuses to renew too early, or without an active fixed plan", async () => {
    const { service, repo } = make();
    repo.findByStatus.mockResolvedValue(activeFixed(8));
    await expect(service.renewable(ownerId)).rejects.toMatchObject({ statusCode: 409, message: M.RENEW_TOO_EARLY });
    repo.findByStatus.mockResolvedValue(null);
    await expect(service.renewable(ownerId)).rejects.toMatchObject({ statusCode: 409, message: M.RENEW_NOT_ACTIVE });
  });

  it("refuses an owner who is not approved, or is blocked", async () => {
    const { service, findOwner } = make();
    findOwner.mockResolvedValue({ role: "owner", ownerStatus: "pending" });
    await expect(service.prepareToPay(ownerId)).rejects.toMatchObject({ statusCode: 403 });
    findOwner.mockResolvedValue({ role: "owner", ownerStatus: "approved", blocked: true });
    await expect(service.prepareToPay(ownerId)).rejects.toMatchObject({ statusCode: 403 });
  });
});
