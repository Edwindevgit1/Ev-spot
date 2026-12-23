import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSidebar } from "./AdminSidebar";

const owners = vi.fn();
const stations = vi.fn();
const payments = vi.fn();
vi.mock("../services/admin.service", () => ({
  getStationOwners: () => owners(),
  getStationsForReview: () => stations(),
}));
vi.mock("../../payment/services/payment.service", () => ({ getPaymentsNeedingAttention: () => payments() }));
vi.mock("../../../theme/ThemeToggle", () => ({ ThemeToggle: () => null }));

const owner = (ownerStatus: "pending" | "approved") => ({ id: ownerStatus + Math.random(), name: "o", email: "o@x", blocked: false, createdAt: "", ownerStatus });

describe("AdminSidebar waiting-for-action badges", () => {
  beforeEach(() => {
    owners.mockReset();
    stations.mockReset();
    payments.mockReset();
  });

  it("shows the count next to each page that has something waiting, and hides zero", async () => {
    owners.mockResolvedValue([owner("pending"), owner("pending"), owner("approved")]);
    stations.mockResolvedValue([{ id: "s1" }]);
    payments.mockResolvedValue({ items: [], truncated: false });
    render(
      <MemoryRouter>
        <AdminSidebar name="Admin" email="a@x" onLogout={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("link", { name: "Station owners, 2 waiting for action" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Stations, 1 waiting for action" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Payments" })).toBeTruthy();
  });

  it("clears the badge once the waiting items are handled, after the admin moves on", async () => {
    owners.mockResolvedValueOnce([owner("pending")]).mockResolvedValue([owner("approved")]);
    stations.mockResolvedValue([]);
    payments.mockResolvedValue({ items: [], truncated: false });
    render(
      <MemoryRouter initialEntries={["/admin/owners"]}>
        <AdminSidebar name="Admin" email="a@x" onLogout={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("link", { name: "Station owners, 1 waiting for action" })).toBeTruthy();
    // The owner is approved on the page; moving on reloads the counts.
    fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "Station owners" })).toBeTruthy());
  });

  it("a failed load shows no badge", async () => {
    owners.mockRejectedValue(new Error("down"));
    stations.mockRejectedValue(new Error("down"));
    payments.mockRejectedValue(new Error("down"));
    render(
      <MemoryRouter>
        <AdminSidebar name="Admin" email="a@x" onLogout={() => {}} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(owners).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Station owners" })).toBeTruthy();
  });
});
