import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PaymentLedger from "./PaymentLedger";
import type { LedgerEntry, LedgerPage } from "../../payment/services/ledger.service";

const getLedger = vi.fn();
vi.mock("../../payment/services/ledger.service", () => ({ getPaymentLedger: (p?: unknown) => getLedger(p) }));

const totals = { creditsPaise: 60_000, debitsPaise: 15_000, topUpsPaise: 50_000, refundsPaise: 10_000, earningsPaise: 0 };
const entry = (o: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: "t1",
  type: "topup",
  direction: "credit",
  amountPaise: 50_000,
  balanceAfterPaise: 50_000,
  note: "Money added",
  createdAt: "2026-12-13T05:50:00.000Z",
  user: { id: "u1", name: "Asha Driver", role: "user" },
  ...o,
});
const page = (transactions: LedgerEntry[], totalCount = transactions.length): LedgerPage => ({ totals, transactions, totalCount, nextCursor: null });

describe("admin: the payments ledger", () => {
  beforeEach(() => {
    getLedger.mockReset();
  });

  it("shows the platform totals and each payment with its account", async () => {
    getLedger.mockResolvedValue(
      page([
        entry(),
        entry({ id: "t2", type: "booking", direction: "debit", amountPaise: 15_000, note: "Booking fee paid", bookingId: "64b1f0a2c3d4e5f6a7b8c9d0", user: { id: "u2", name: "Ben", role: "user" } }),
      ]),
    );
    render(<PaymentLedger />);
    const list = await screen.findByTestId("ledger-list");
    expect(within(list).getByText(/Asha Driver/)).toBeTruthy();
    expect(within(list).getByText(/BKG-/)).toBeTruthy();
    expect(within(list).getByText("+₹500.00")).toBeTruthy();
    expect(within(list).getByText("−₹150.00")).toBeTruthy();
    expect(screen.getByText("₹500.00")).toBeTruthy();
    expect(getLedger).toHaveBeenCalledWith({ limit: 10, page: 1 });
  });

  it("filters by kind, starting again from the first page", async () => {
    getLedger.mockResolvedValueOnce(page([entry()])).mockResolvedValueOnce(page([entry({ id: "r1", type: "refund", note: "Refund" })]));
    render(<PaymentLedger />);
    await screen.findByTestId("ledger-list");
    fireEvent.click(screen.getByRole("tab", { name: "Refunds" }));
    await waitFor(() => expect(getLedger).toHaveBeenLastCalledWith({ type: "refund", limit: 10, page: 1 }));
    expect(await screen.findByText(/Refund · Asha Driver/)).toBeTruthy();
  });

  it("shows the first page, the page you are on and the last page by number, and leaves the rest out", async () => {
    getLedger.mockResolvedValueOnce(page([entry()], 75)); // 8 pages of 10
    render(<PaymentLedger />);
    await screen.findByTestId("ledger-list");
    const nav = screen.getByRole("navigation", { name: "Payment pages" });
    expect(within(nav).getByRole("button", { name: "Page 1" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("button", { name: "Page 8" })).toBeTruthy();
    expect(within(nav).queryByRole("button", { name: "Page 2" })).toBeNull();
    expect(within(nav).getAllByText("…")).toHaveLength(1);
  });

  it("from the 7th page of 12, one click goes back to the first page; the last page is one click away too", async () => {
    getLedger.mockImplementation(async (p: { page?: number }) => page([entry({ id: `p${p.page}`, note: `Page ${p.page} note` })], 120));
    render(<PaymentLedger />);
    await screen.findByTestId("ledger-list");
    for (let n = 2; n <= 7; n++) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      await waitFor(() => expect(screen.getByRole("button", { name: `Page ${n}` }).getAttribute("aria-current")).toBe("page"));
    }
    const nav = screen.getByRole("navigation", { name: "Payment pages" });
    expect(within(nav).getByRole("button", { name: "Page 12" })).toBeTruthy();
    expect(within(nav).getAllByText("…")).toHaveLength(2);

    fireEvent.click(within(nav).getByRole("button", { name: "Page 1" }));
    await waitFor(() => expect(getLedger).toHaveBeenLastCalledWith({ limit: 10, page: 1 }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Page 1" }).getAttribute("aria-current")).toBe("page"));
    expect(screen.getByText(/Page 1 note/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Page 12" }));
    await waitFor(() => expect(getLedger).toHaveBeenLastCalledWith({ limit: 10, page: 12 }));
    expect(screen.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(true);
  });

  it("does not show the page controls when everything fits on one page", async () => {
    getLedger.mockResolvedValueOnce(page([entry()], 3));
    render(<PaymentLedger />);
    await screen.findByTestId("ledger-list");
    expect(screen.queryByRole("navigation", { name: "Payment pages" })).toBeNull();
  });

  it("shows a deleted account plainly, and a failed load as an alert", async () => {
    getLedger.mockResolvedValueOnce(page([entry({ user: null })]));
    const { unmount } = render(<PaymentLedger />);
    expect(await screen.findByText(/Deleted account/)).toBeTruthy();
    unmount();
    getLedger.mockRejectedValueOnce(new Error("network down"));
    render(<PaymentLedger />);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
