import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminDashboard } from "../../modules/admin/types/dashboard.types";
import AdminDashboard_ from "./AdminDashboard";

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../../modules/admin/services/adminDashboard.service", () => ({ getAdminDashboard: read }));
vi.mock("../../modules/wallet/services/wallet.service", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));

const series = (n: number, period: "day" | "week" | "month") =>
  Array.from({ length: n }, (_, i) => ({
    start: `2026-12-${String(i + 1).padStart(2, "0")}`,
    bookings: period === "day" && i === n - 1 ? 4 : 0,
    subscriptionRevenuePaise: 0,
    commissionRevenuePaise: 0,
  }));

const DATA: AdminDashboard = {
  generatedAt: "2026-12-14T06:00:00.000Z",
  metrics: { totalUsers: 12, totalOwners: 3, approvedStations: 5, totalBookings: 40, activeChargingSessions: 2, newUsersLast7Days: 4 },
  revenue: {
    platformRevenuePaise: 154_200,
    subscriptionRevenuePaise: 150_000,
    subscriptionPaymentCount: 1,
    commissionRevenuePaise: 4_200,
    commissionCount: 1,
    simulated: { subscriptionRevenuePaise: 999_000, commissionRevenuePaise: 8_000 },
    unclassified: { subscriptionRevenuePaise: 777, commissionRevenuePaise: 0 },
    refundsToDriversPaise: 500,
    completedChargingSessions: 2,
  },
  pending: {
    driverEnergyDue: { count: 1, paise: 22_000 },
    ownerPayouts: { count: 2, paise: 3_000 },
    driverRefunds: { count: 0, paise: 0 },
  },
  activity: { day: series(30, "day"), week: series(12, "week"), month: series(12, "month") },
  recent: {
    bookings: [{ id: "b1", driverName: "Asha Driver", stationName: "Marine Drive Hub", carLabel: "Nexon", status: "awaiting_payment", amountPaise: 1200, createdAt: "2026-12-14T05:00:00.000Z" }],
    users: [{ id: "u1", name: "Ben Driver", role: "user", createdAt: "2026-12-14T05:00:00.000Z" }],
    pendingStations: [{ id: "s1", name: "Waiting Hub", code: "EVS-2", ownerName: "Olive Owner", createdAt: "2026-12-10T05:00:00.000Z" }],
    activities: [{ kind: "commission", at: "2026-12-14T05:00:00.000Z", title: "Commission recorded", detail: "Olive Owner", amountPaise: 4_200, mode: "live" }],
  },
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminDashboard_ />
    </MemoryRouter>,
  );

describe("admin dashboard", () => {
  beforeEach(() => {
    read.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a loading state first, then the six figures from the server", async () => {
    read.mockResolvedValue(DATA);
    renderPage();
    expect(screen.getByLabelText("Loading the dashboard")).toBeInTheDocument();

    const headline = await screen.findByRole("region", { name: "Headline figures" });
    expect(within(headline).getByText("Total users").parentElement!.parentElement).toHaveTextContent("12");
    expect(within(headline).getByText("Total owners").parentElement!.parentElement).toHaveTextContent("3");
    expect(within(headline).getByText("Total stations").parentElement!.parentElement).toHaveTextContent("5");
    expect(within(headline).getByText("Total bookings").parentElement!.parentElement).toHaveTextContent("40");
    expect(within(headline).getByText("Platform revenue").parentElement!.parentElement).toHaveTextContent("₹1542.00");
    expect(within(headline).getByText("Active charging sessions").parentElement!.parentElement).toHaveTextContent("2");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("keeps simulated and unclassified money out of platform revenue", async () => {
    read.mockResolvedValue(DATA);
    renderPage();
    const money = await screen.findByRole("region", { name: "Money" });
    expect(money).toHaveTextContent("Subscription revenue");
    expect(money).toHaveTextContent("₹1500.00");
    expect(money).toHaveTextContent("Not counted as revenue");
    expect(money).toHaveTextContent("Simulated");
    expect(money).toHaveTextContent("₹10070.00");
    expect(money).toHaveTextContent("Driver energy still due");
  });

  it("changes the period of one analytics chart without changing the other", async () => {
    read.mockResolvedValue(DATA);
    renderPage();
    const analytics = await screen.findByRole("region", { name: "Analytics" });
    const bookingCard = within(analytics).getByRole("heading", { name: "Booking activity" }).parentElement!.parentElement!;
    const revenueCard = within(analytics).getByRole("heading", { name: "Platform revenue" }).parentElement!.parentElement!;

    fireEvent.click(within(bookingCard).getByRole("button", { name: "Monthly" }));

    expect(within(bookingCard).getByRole("button", { name: "Monthly" })).toHaveAttribute("aria-pressed", "true");
    expect(within(bookingCard).getByRole("button", { name: "Daily" })).toHaveAttribute("aria-pressed", "false");
    expect(bookingCard).toHaveTextContent("in the last 12 months");
    expect(within(revenueCard).getByRole("button", { name: "Daily" })).toHaveAttribute("aria-pressed", "true");
    expect(within(revenueCard).getByRole("button", { name: "Monthly" })).toHaveAttribute("aria-pressed", "false");
    expect(revenueCard).toHaveTextContent("in the last 30 days");
  });

  it("shows the recent lists with a link to the page that manages each one", async () => {
    read.mockResolvedValue(DATA);
    renderPage();
    const recent = await screen.findByRole("region", { name: "Recent activity" });
    expect(within(recent).getByText("Asha Driver", { exact: false })).toBeInTheDocument();
    const links = within(recent).getAllByRole("link", { name: /View all/ });
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/admin/users", "/admin/stations", "/admin/subscriptions"]);
    expect(within(recent).getByText("Waiting Hub")).toBeInTheDocument();
  });

  it("says when it could not load, and retries", async () => {
    read.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(DATA);
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("could not be loaded");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Headline figures" })).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("refreshes every minute while visible, and keeps the last figures with a notice when a refresh fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    read.mockResolvedValueOnce(DATA).mockRejectedValueOnce(new Error("down"));
    renderPage();
    await screen.findByRole("region", { name: "Headline figures" });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Could not refresh"));
    expect(screen.getByRole("region", { name: "Headline figures" })).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
