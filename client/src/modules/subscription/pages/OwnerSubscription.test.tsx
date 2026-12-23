import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OwnerSubscription from "./OwnerSubscription";

const api = vi.hoisted(() => ({ plans: vi.fn(), current: vi.fn(), history: vi.fn(), commissions: vi.fn(), renew: vi.fn(), wallet: vi.fn() }));
vi.mock("../services/subscription.service", async (original) => ({
  ...(await original<typeof import("../services/subscription.service")>()),
  getOwnerPlans: api.plans,
  getCurrentSubscription: api.current,
  getSubscriptionHistory: api.history,
  getOwnerCommissions: api.commissions,
  renewFromWallet: api.renew,
}));
vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${p / 100}` }));
vi.mock("../../wallet/services/wallet.service", () => ({ getOwnerWallet: api.wallet }));

const active = {
  id: "s1",
  model: "fixed",
  status: "active",
  pricing: { planVersion: 1, monthlyAmountPaise: 50_000, commissionPercent: null },
  paymentStatus: "paid",
  renewalStatus: "due",
  startDate: "2026-11-15T05:00:00.000Z",
  expiryDate: "2026-12-15T05:00:00.000Z",
  cancelledAt: null as string | null,
};
// No gateway, as in production today: renewal is paid from the wallet and must not depend on one.
const current = {
  access: { hasAccess: true, reason: null },
  active,
  pending: null,
  openPayment: null,
  nextRenewalDate: active.expiryDate,
  canRenew: true,
  switching: { fixed: { allowed: false }, commission: { allowed: false } },
  testPaymentsEnabled: false,
  paymentsConfigured: false,
};

describe("renewing a fixed plan", () => {
  beforeEach(() => {
    api.plans.mockResolvedValue({ plans: [], current });
    api.current.mockResolvedValue(current);
    api.history.mockResolvedValue({ subscriptions: [active], payments: [] });
    api.commissions.mockResolvedValue({ commissions: [], totals: { grossPaise: 0, commissionPaise: 0, ownerNetPaise: 0, count: 0 } });
    api.wallet.mockResolvedValue({ balancePaise: 90_000 });
    api.renew.mockReset().mockResolvedValue({});
  });

  it("pays from the wallet with no gateway configured", async () => {
    render(
      <MemoryRouter>
        <OwnerSubscription />
      </MemoryRouter>,
    );
    const button = await screen.findByRole("button", { name: "Renew for ₹500" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(api.renew).toHaveBeenCalledTimes(1);
  });
});

describe("cancelling the current plan", () => {
  const withActive = (over: Partial<typeof active>) => ({ ...current, active: { ...active, ...over } });
  const commission = {
    ...active,
    id: "c1",
    model: "commission",
    renewalStatus: "not_applicable",
    expiryDate: null,
    pricing: { planVersion: 1, monthlyAmountPaise: null, commissionPercent: 10 },
    agreementAcceptedAt: "2026-11-15T05:00:00.000Z",
  };
  const load = (cur: unknown) => {
    api.plans.mockResolvedValue({ plans: [], current: cur });
    api.current.mockResolvedValue(cur);
    api.history.mockResolvedValue({ subscriptions: [], payments: [] });
    api.commissions.mockResolvedValue({ commissions: [], totals: { grossPaise: 0, commissionPaise: 0, ownerNetPaise: 0, count: 0 } });
    api.wallet.mockResolvedValue({ balancePaise: 0 });
    render(
      <MemoryRouter>
        <OwnerSubscription />
      </MemoryRouter>,
    );
  };

  it("offers Cancel plan on a running monthly plan", async () => {
    load(current);
    expect(await screen.findByRole("button", { name: "Cancel plan" })).toBeEnabled();
  });

  it("offers Cancel plan on a commission plan", async () => {
    load({ ...current, active: commission, canRenew: false });
    expect(await screen.findByRole("button", { name: "Cancel plan" })).toBeEnabled();
  });

  it("still lets the owner end a plan that was cancelled earlier and is running to its month end", async () => {
    load(withActive({ cancelledAt: "2026-12-01T00:00:00.000Z" }));
    expect(await screen.findByRole("button", { name: "End plan now" })).toBeEnabled();
  });
});
