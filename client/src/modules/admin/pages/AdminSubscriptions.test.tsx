import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RevenueWallet, SubscriptionSummary } from "../../subscription/services/subscription.service";
import AdminSubscriptions from "./AdminSubscriptions";

const api = vi.hoisted(() => ({ plans: vi.fn(), summary: vi.fn(), owners: vi.fn(), payments: vi.fn(), commissions: vi.fn(), revenue: vi.fn(), price: vi.fn(), enable: vi.fn() }));
vi.mock("../../subscription/services/subscription.service", async (original) => ({
  ...(await original<typeof import("../../subscription/services/subscription.service")>()),
  getAdminPlans: api.plans,
  getAdminSummary: api.summary,
  getAdminOwnerSubscriptions: api.owners,
  getAdminPayments: api.payments,
  getAdminCommissions: api.commissions,
  getAdminRevenue: api.revenue,
  savePlanPrice: api.price,
  setPlanEnabled: api.enable,
}));
vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${p / 100}` }));

const summary: SubscriptionSummary = {
  counts: { active: 0, pending: 0, expired: 0, ended: 0, cancelled: 0 },
  byModel: { fixed: 0, commission: 0 },
  fixedRevenuePaise: 90_000,
  fixedPaymentCount: 1,
  simulatedRevenuePaise: 50_000,
  unclassifiedRevenuePaise: 70_000,
  commissionEarnedPaise: 0,
  commissionGrossPaise: 0,
  commissionCount: 0,
  simulatedCommissionPaise: 1_200,
  unclassifiedCommissionPaise: 3_400,
};
const entry = { ownerId: "o1", ownerEmail: null, planType: "fixed" as const, kind: "initial" as const, createdAt: "2026-12-10T05:00:00.000Z" };
const revenue: RevenueWallet = {
  balancePaise: 90_000,
  count: 1,
  simulated: { totalPaise: 50_000, count: 1 },
  unclassified: { totalPaise: 70_000, count: 1 },
  entries: [
    { ...entry, id: "1", paymentId: "p1", ownerName: "Real Owner", amountPaise: 90_000, mode: "live" },
    { ...entry, id: "2", paymentId: "p2", ownerName: "Pretend Owner", amountPaise: 50_000, mode: "simulated" },
    { ...entry, id: "3", paymentId: "p3", ownerName: "Old Owner", amountPaise: 70_000, mode: null },
  ],
  missing: {
    totalPaise: 30_000,
    count: 1,
    payments: [{ paymentId: "p4", ownerId: "o4", ownerName: "Lost Owner", kind: "renewal", amountPaise: 30_000, mode: "simulated", paidAt: "2026-12-10T05:00:00.000Z" }],
  },
};
const row = (name: string) => screen.getByText(name).closest("li")!;

describe("admin subscriptions: real and simulated revenue", () => {
  beforeEach(() => {
    for (const fn of [api.plans, api.owners, api.payments, api.commissions]) fn.mockResolvedValue([]);
    api.summary.mockResolvedValue(summary);
    api.revenue.mockResolvedValue(revenue);
  });

  it("shows real money as the total and keeps the rest apart, each line labelled", async () => {
    render(<AdminSubscriptions />);
    const wallet = await screen.findByRole("region", { name: "Revenue wallet" });
    await within(wallet).findByText("Real Owner");
    expect(within(wallet).getByText("₹900")).toBeInTheDocument();
    expect(wallet).toHaveTextContent("Not included: simulated ₹500 (1), unclassified ₹700 (1)");
    expect(row("Real Owner")).toHaveTextContent(/Real.*\+₹900/);
    expect(row("Pretend Owner")).toHaveTextContent("Simulated");
    expect(row("Pretend Owner")).not.toHaveTextContent("+₹");
    expect(row("Old Owner")).toHaveTextContent("Unclassified");
    expect(screen.getByRole("region", { name: "Summary" })).toHaveTextContent("not included: ₹500 simulated, ₹700 unclassified");
  });

  it("lists paid payments with no revenue record separately, and only when there are some", async () => {
    const { unmount } = render(<AdminSubscriptions />);
    const missing = await screen.findByRole("region", { name: "Payments missing revenue records" });
    expect(missing).toHaveTextContent("Paid, but no revenue record: ₹300 (1)");
    expect(within(missing).getByText("Lost Owner").closest("li")).toHaveTextContent("Simulated");
    unmount();

    api.revenue.mockResolvedValue({ ...revenue, missing: { totalPaise: 0, count: 0, payments: [] } });
    render(<AdminSubscriptions />);
    await screen.findByText("Real Owner");
    expect(screen.queryByRole("region", { name: "Payments missing revenue records" })).not.toBeInTheDocument();
  });

  it("shows only real commission as earned and labels every commission record", async () => {
    const row = {
      ownerId: "o1",
      stationId: "s1",
      grossPaise: 10_000,
      commissionPercent: 10,
      originalCommissionPaise: 1_000,
      ownerNetPaise: 9_000,
      refundedPaise: 0,
      status: "accrued",
      settlement: "retained",
      createdAt: entry.createdAt,
    };
    api.commissions.mockResolvedValue([
      { ...row, id: "c1", bookingId: "b1", commissionPaise: 1_200, mode: "simulated", ownerName: "Pretend Station" },
      { ...row, id: "c2", bookingId: "b2", commissionPaise: 3_400, mode: null, ownerName: "Old Station" },
    ]);
    render(<AdminSubscriptions />);
    const totals = await screen.findByRole("region", { name: "Summary" });
    await within(totals).findByText("Commission earned (real)");
    expect(totals).toHaveTextContent("not included: ₹12 simulated, ₹34 unclassified");
    fireEvent.click(screen.getByRole("tab", { name: "Commission transactions" }));
    expect((await screen.findByText(/^Pretend Station ·/)).closest("li")).toHaveTextContent("Simulated");
    expect(screen.getByText(/^Old Station ·/).closest("li")).toHaveTextContent("Unclassified");
  });
});

describe("admin subscriptions: editing a plan", () => {
  const plan = { model: "fixed", enabled: false, monthlyAmountPaise: null, commissionPercent: null, version: 1 };

  beforeEach(() => {
    for (const fn of [api.owners, api.payments, api.commissions]) fn.mockResolvedValue([]);
    api.plans.mockResolvedValue([plan]);
    api.summary.mockResolvedValue(summary);
    api.revenue.mockResolvedValue(revenue);
    api.price.mockReset().mockResolvedValue(plan);
    api.enable.mockReset().mockResolvedValue(plan);
  });

  const openEditor = async () => {
    render(<AdminSubscriptions />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Fixed monthly plan" }));
    return screen.getByRole("alertdialog");
  };

  it("shows no price field until Edit is pressed, then saves price and availability together", async () => {
    render(<AdminSubscriptions />);
    await screen.findByRole("button", { name: "Edit Fixed monthly plan" });
    expect(screen.queryByRole("textbox", { name: "Monthly amount (₹)" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit Fixed monthly plan" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByRole("switch")).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Monthly amount (₹)" }), { target: { value: "499" } });
    fireEvent.click(within(dialog).getByRole("switch"));
    expect(api.price).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.enable).toHaveBeenCalledWith("fixed", true));
    expect(api.price).toHaveBeenCalledWith("fixed", { monthlyAmountRupees: 499 });
  });

  it("saves nothing when the popup is cancelled", async () => {
    const dialog = await openEditor();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Monthly amount (₹)" }), { target: { value: "499" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.price).not.toHaveBeenCalled();
    expect(api.enable).not.toHaveBeenCalled();
  });
});
