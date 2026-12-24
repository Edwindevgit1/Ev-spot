import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WalletCard } from "./WalletCard";

const api = vi.hoisted(() => ({ wallet: vi.fn(), options: vi.fn(), start: vi.fn(), confirm: vi.fn(), test: vi.fn(), pay: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("../services/wallet.service", () => ({
  getWallet: api.wallet,
  getOwnerWallet: api.wallet,
  getTopUpOptions: api.options,
  startTopUp: api.start,
  confirmTopUp: api.confirm,
  topUpWallet: api.test,
  topUpOwnerWallet: api.test,
}));
vi.mock("../services/razorpay", () => ({ payWithRazorpay: api.pay }));
vi.mock("../../../lib/notify", () => ({ notify: { success: api.success, error: api.error } }));

const wallet = { balancePaise: 0, topUpEnabled: false, totals: { creditsPaise: 0, debitsPaise: 0, topUpsPaise: 0, refundsPaise: 0, earningsPaise: 0 }, transactions: [], refunds: [] };
const order = { id: "t1", orderId: "order_1", amountPaise: 20_000, currency: "INR", keyId: "rzp_test_x" };
const show = (variant?: "owner") =>
  render(
    <MemoryRouter>
      <WalletCard variant={variant} />
    </MemoryRouter>,
  );
const add = async () => fireEvent.click(await screen.findByRole("button", { name: "+ ₹200" }));

describe("adding money to a wallet", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.wallet.mockResolvedValue(wallet);
    api.options.mockResolvedValue({ enabled: true, testMode: true });
    api.start.mockResolvedValue(order);
    api.pay.mockResolvedValue({ paymentId: "pay_1", signature: "s" });
    api.confirm.mockResolvedValue(true);
  });

  it.each([undefined, "owner"] as const)("pays through Razorpay when it is set up (%s)", async (variant) => {
    show(variant);
    await add();
    await waitFor(() => expect(api.success).toHaveBeenCalledWith("₹200.00 added to your wallet."));
    expect(api.start).toHaveBeenCalledWith(200);
    expect(api.pay).toHaveBeenCalledWith(order);
    expect(api.confirm).toHaveBeenCalledWith("t1", { paymentId: "pay_1", signature: "s" });
    expect(api.test).not.toHaveBeenCalled();
  });

  it("says nothing, and reports nothing, when the window is closed without paying", async () => {
    api.pay.mockResolvedValue(null);
    show();
    await add();
    await waitFor(() => expect(screen.getByRole("button", { name: "+ ₹200" })).toBeEnabled());
    expect(api.pay).toHaveBeenCalled();
    for (const f of [api.confirm, api.success, api.error]) expect(f).not.toHaveBeenCalled();
  });

  it("never tells somebody who has paid that it failed", async () => {
    for (const later of [() => api.confirm.mockResolvedValue(false), () => api.confirm.mockRejectedValue(new Error("offline"))]) {
      later();
      const { unmount } = show();
      await add();
      await waitFor(() => expect(api.success).toHaveBeenCalledWith("Payment received. The money will be in your wallet in a few minutes."));
      expect(api.error).not.toHaveBeenCalled();
      api.success.mockClear();
      unmount();
    }
  });

  it("shows why a payment could not be started", async () => {
    api.start.mockRejectedValue(new Error("The payment could not be started."));
    show();
    await add();
    await waitFor(() => expect(api.error).toHaveBeenCalledWith("The payment could not be started."));
    expect(api.pay).not.toHaveBeenCalled();
  });

  it("adds test money without Razorpay's keys, and offers nothing when neither is on", async () => {
    api.options.mockRejectedValue(new Error("down"));
    api.wallet.mockResolvedValue({ ...wallet, topUpEnabled: true });
    const { unmount } = show();
    await add();
    await waitFor(() => expect(api.test).toHaveBeenCalledWith(200));
    expect(api.start).not.toHaveBeenCalled();
    unmount();

    api.wallet.mockResolvedValue(wallet);
    show();
    expect(await screen.findByText(/Adding money is not available yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ ₹200" })).toBeNull();
  });
});
