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
    energyKwh: 30,
    tariffPaisePerKwh: 1000,
    consumedKwh: 10,
    consumedPaise: 10000,
    requestedAt: "2026-12-10T04:00:00.000Z",
    payment: { status: "unpaid", amountDuePaise: 10000, amountPaidPaise: 0, revision: 1, amountBasis: "owner_entered" },
    charging: { state: "finished", delivered: { energyKwh: 10, source: "owner_entered" }, estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 30, source: "station_reported_estimate" } },
  } as WalkIn,
  notifyMock: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  listWalkIns: vi.fn(),
  payWalkIn: vi.fn(),
}));

vi.mock("../../../lib/notify", () => ({ notify: notifyMock }));
vi.mock("../services/walkIn.service", () => ({ listWalkIns, payWalkIn, cancelWalkIn: vi.fn() }));
const getWallet = vi.hoisted(() => vi.fn());
vi.mock("../../../utils/money", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));
vi.mock("../../wallet/services/wallet.service", () => ({ getWallet }));

const apiError = (status: number, code: string, message: string) => new AxiosError(message, "ERR_BAD_REQUEST", undefined, undefined, { status, data: { message, code } } as never);
const show = () =>
  render(
    <MemoryRouter>
      <MyWalkIns />
    </MemoryRouter>,
  );
const withPayment = (p: Partial<WalkIn["payment"]>, o: Partial<WalkIn> = {}): WalkIn => ({ ...base, ...o, payment: { ...base.payment!, ...p } as WalkIn["payment"] });

describe("driver's walk-ins: the payment block (Phase 7d)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getWallet.mockResolvedValue({ balancePaise: 50_000 });
    listWalkIns.mockResolvedValue([base]);
  });

  it("sends the displayed amount (from the server's payment block) and shows success only after the server confirms", async () => {
    let resolve!: (w: WalkIn) => void;
    payWalkIn.mockReturnValue(new Promise<WalkIn>((r) => (resolve = r)));
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹100.00 from wallet/ }));
    await waitFor(() => expect(payWalkIn).toHaveBeenCalledWith(base.id, 10000));
    expect(notifyMock.success).not.toHaveBeenCalled();
    resolve(withPayment({ status: "paid", amountDuePaise: 0, amountPaidPaise: 10000 }, { status: "completed", active: false }));
    await waitFor(() => expect(notifyMock.success).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: /Pay ₹/ })).toBeNull();
  });

  it("repeated clicks send one payment", async () => {
    payWalkIn.mockReturnValue(new Promise(() => undefined));
    show();
    const button = await screen.findByRole("button", { name: /Pay ₹100.00 from wallet/ });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(payWalkIn).toHaveBeenCalledTimes(1);
  });

  it("AMOUNT_CHANGED: nothing is retried, the session is read again, the change is explained and the new amount is the one offered", async () => {
    payWalkIn.mockRejectedValue(apiError(409, "AMOUNT_CHANGED", "changed"));
    listWalkIns.mockResolvedValueOnce([base]).mockResolvedValue([withPayment({ amountDuePaise: 12000, revision: 2 }, { consumedPaise: 12000, consumedKwh: 12 })]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹100.00 from wallet/ }));
    await waitFor(() => expect(notifyMock.error).toHaveBeenCalledWith(expect.stringContaining("amount has changed")));
    expect(await screen.findByRole("button", { name: /Pay ₹120.00 from wallet/ })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/changed from ₹100.00 to ₹120.00. Nothing was taken/);
    expect(payWalkIn).toHaveBeenCalledTimes(1);
    expect(listWalkIns).toHaveBeenCalledTimes(2);
  });

  it("insufficient funds from the server: shows the error and the wallet link, and does not pretend success", async () => {
    getWallet.mockResolvedValue({ balancePaise: 99_999 });
    payWalkIn.mockRejectedValue(apiError(400, "INSUFFICIENT_BALANCE", "Your wallet balance is too low."));
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹100.00 from wallet/ }));
    await waitFor(() => expect(notifyMock.error).toHaveBeenCalledWith("Your wallet balance is too low."));
    expect(await screen.findByRole("link", { name: "Add money" })).toBeTruthy();
    expect(notifyMock.success).not.toHaveBeenCalled();
  });

  it("a short wallet balance disables Pay and links to the wallet", async () => {
    getWallet.mockResolvedValue({ balancePaise: 500 });
    show();
    expect(await screen.findByRole("link", { name: "Add money" })).toBeTruthy();
    expect((screen.getByRole("button", { name: /Pay ₹100.00 from wallet/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    ["processing", withPayment({ status: "processing" })],
    ["paid", withPayment({ status: "paid", amountDuePaise: 0, amountPaidPaise: 10000 }, { status: "completed", active: false })],
    ["written off", withPayment({ status: "written_off", amountDuePaise: 0, amountWrittenOffPaise: 10000 }, { status: "written_off", active: false })],
    ["not due", withPayment({ status: "not_due", amountDuePaise: 0 }, { status: "charging" })],
    ["an unknown status", withPayment({ status: "mystery" })],
  ])("%s: there is no Pay button", async (_n, w) => {
    listWalkIns.mockResolvedValue([w]);
    show();
    await screen.findByText("Owner Seed City Hub");
    expect(screen.queryByRole("button", { name: /Pay ₹/ })).toBeNull();
  });

  it("shows what the station recorded: the estimate with the station label, and the delivered energy entered by the owner", async () => {
    show();
    await screen.findByText("Owner Seed City Hub");
    expect(screen.getByTestId("estimate-source").textContent).toBe("Reported by the station; entered by the owner.");
    expect(screen.getByTestId("charging-info").textContent).toMatch(/Energy delivered: 10 kWh/);
  });

  it("without charging info or a payment block it still works as before (old server)", async () => {
    const legacy = { ...base, payment: undefined, charging: undefined } as WalkIn;
    listWalkIns.mockResolvedValue([legacy]);
    payWalkIn.mockResolvedValue({ ...legacy, status: "completed", active: false });
    show();
    expect(screen.queryByTestId("charging-info")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹100.00 from wallet/ }));
    await waitFor(() => expect(payWalkIn).toHaveBeenCalledWith(base.id, 10000));
  });
});
