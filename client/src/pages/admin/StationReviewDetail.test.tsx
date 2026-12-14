import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StationReviewDetail from "./StationReviewDetail";

const { getStation, getStanding } = vi.hoisted(() => ({ getStation: vi.fn(), getStanding: vi.fn() }));
vi.mock("../../services/admin.service", async (original) => ({
  ...(await original<typeof import("../../services/admin.service")>()),
  getStationForReview: getStation,
  getOwnerStanding: getStanding,
}));
vi.mock("../../modules/station/components/StationLocationMap", () => ({ default: () => <div /> }));

const station = {
  id: "st1",
  name: "Hub One",
  code: "HUB1",
  providerType: "independent",
  address: "1 Main Road",
  latitude: 12.9,
  longitude: 77.6,
  connectors: [],
  status: "available",
  reviewStatus: "approved",
  blocked: false,
  createdAt: "2026-12-01T05:00:00.000Z",
  reviewHistory: [],
  owner: { id: "o1", name: "Owner One", email: "owner@example.com", blocked: false },
} as never;

const standing = (over: Record<string, unknown> = {}) => ({
  ownerId: "o1",
  ownerStatus: "approved",
  blocked: false,
  subscription: { id: "s1", model: "fixed", status: "active", cancelledAt: null, endedAt: null, endedReason: null, expiryDate: "2026-12-30T05:00:00.000Z", startDate: "2026-11-30T05:00:00.000Z" },
  access: { receiveBookings: true, startSessions: true, receivePayouts: true, showOnMap: true },
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/admin/stations/st1"]}>
      <Routes>
        <Route path="/admin/stations/:id" element={<StationReviewDetail />} />
      </Routes>
    </MemoryRouter>,
  );

describe("station review: how the owner stands", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getStation.mockResolvedValue(station);
  });

  it("shows a subscribed owner's approval, plan, end date and that drivers can see the station", async () => {
    getStanding.mockResolvedValue(standing());
    renderPage();

    expect(await screen.findByText("How the owner stands")).toBeInTheDocument();
    expect(await screen.findByText("Fixed monthly plan")).toBeInTheDocument();
    expect(screen.getByText("Approval").nextElementSibling).toHaveTextContent("Approved");
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Yes, stations are on the map")).toBeInTheDocument();
    expect(getStanding).toHaveBeenCalledWith("o1");
    expect(screen.getByRole("link", { name: "View owner details" })).toHaveAttribute("href", "/admin/station-owners/o1");
  });

  it("shows an owner with no plan as hidden from drivers", async () => {
    getStanding.mockResolvedValue(standing({ subscription: null, access: { receiveBookings: false, startSessions: false, receivePayouts: false, showOnMap: false } }));
    renderPage();

    expect(await screen.findByText("No plan chosen")).toBeInTheDocument();
    expect(screen.getByText("No, stations are hidden")).toBeInTheDocument();
  });

  it("shows a blocked owner as blocked", async () => {
    getStanding.mockResolvedValue(standing({ blocked: true }));
    renderPage();

    expect(await screen.findByText("Blocked")).toBeInTheDocument();
  });

  it("says so when the owner's standing cannot be loaded", async () => {
    getStanding.mockRejectedValue(new Error("network down"));
    renderPage();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
