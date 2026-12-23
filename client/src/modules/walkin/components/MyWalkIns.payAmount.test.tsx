import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AxiosError } from "axios";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WalkIn } from "../constants/walkIn.types";
import { MyWalkIns } from "./MyWalkIns";

const { base, notifyMock, listWalkIns, payWalkIn } = vi.hoisted(() => ({
  base: {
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
  notifyMock: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  listWalkIns: vi.fn(),
  payWalkIn: vi.fn(),
}));

vi.mock("../../../lib/notify", () => ({ notify: notifyMock }));
vi.mock("../services/walkIn.service", () => ({ listWalkIns, payWalkIn, cancelWalkIn: vi.fn() }));
vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));
vi.mock("../../wallet/services/wallet.service", () => ({ getWallet: vi.fn().mockResolvedValue({ balancePaise: 50000 }) }));

const amountChanged = () => new AxiosError("conflict", "ERR_BAD_REQUEST", undefined, undefined, { status: 409, data: { message: "The amount due has changed.", code: "AMOUNT_CHANGED" } } as never);
const show = () =>
  render(
    <MemoryRouter>
      <MyWalkIns />
    </MemoryRouter>,
  );

describe("driver's walk-ins: confirming the amount (Phase 7e)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listWalkIns.mockResolvedValue([base]);
  });

  it("pays with the amount the button showed", async () => {
    payWalkIn.mockResolvedValue({ ...base, status: "completed", active: false });
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹100.00 from wallet/ }));
    await waitFor(() => expect(payWalkIn).toHaveBeenCalledWith(base.id, 10000));
  });

  it("when the station has corrected the energy, takes nothing, says so, and shows the new amount", async () => {
    payWalkIn.mockRejectedValue(amountChanged());
    listWalkIns.mockResolvedValueOnce([base]).mockResolvedValue([{ ...base, consumedKwh: 12, consumedPaise: 12000 }]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹100.00 from wallet/ }));
    await waitFor(() => expect(notifyMock.error).toHaveBeenCalledWith(expect.stringContaining("amount has changed")));
    expect(await screen.findByRole("button", { name: /Pay ₹120.00 from wallet/ })).toBeTruthy();
    expect(listWalkIns).toHaveBeenCalledTimes(2);
  });

  it("shows a written-off walk-in clearly, with no pay button", async () => {
    listWalkIns.mockResolvedValue([{ ...base, status: "written_off", active: false, statusNote: "EV Spot support closed this payment. Nothing more is due." }]);
    show();
    await waitFor(() => expect(screen.getByText("Owner Seed City Hub")).toBeTruthy());
    expect(screen.getByText("Closed by support")).toBeTruthy();
    expect(screen.getByText(/Nothing more is due/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /from wallet/ })).toBeNull();
  });
});
