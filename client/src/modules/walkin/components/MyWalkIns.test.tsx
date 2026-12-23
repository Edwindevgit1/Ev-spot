import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { WalkIn } from "../constants/walkIn.types";
import { MyWalkIns } from "./MyWalkIns";

const { walkIn } = vi.hoisted(() => ({
  walkIn: {
    id: "64b7f0c2a1b2c3d4e5f6a7b8",
    active: true,
    status: "awaiting_payment",
    stationId: "s1",
    stationName: "Owner Seed City Hub",
    carLabel: "BMW · KL 08",
    chargerId: "EVS-910001-C1",
    chargerConnector: "CCS2",
    chargerPowerKw: 60,
    socCurrent: 20,
    socTarget: 80,
    energyKwh: 30,
    tariffPaisePerKwh: 1000,
    consumedKwh: 10,
    consumedPaise: 10000,
    requestedAt: "2026-12-10T04:00:00.000Z",
    startedAt: "2026-12-10T04:10:00.000Z",
    finishedAt: "2026-12-10T05:00:00.000Z",
  } as WalkIn,
}));

vi.mock("../services/walkIn.service", () => ({
  listWalkIns: vi.fn().mockResolvedValue([walkIn]),
  payWalkIn: vi.fn(),
  cancelWalkIn: vi.fn(),
}));
vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));
vi.mock("../../wallet/services/wallet.service", () => ({ getWallet: vi.fn().mockResolvedValue({ balancePaise: 50000 }) }));

describe("driver's walk-in list", () => {
  it("shows a walk-in the owner has sent for payment, with the pay button", async () => {
    render(
      <MemoryRouter>
        <MyWalkIns />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("Owner Seed City Hub")).toBeTruthy());
    expect(screen.getByText(/Pay ₹100.00 to complete your session/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pay ₹100.00 from wallet/ })).toBeTruthy();
  });
});
