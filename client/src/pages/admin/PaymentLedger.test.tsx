import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PaymentLedger from "./PaymentLedger";
import type { LedgerEntry, LedgerPage } from "../../modules/payment/ledger.service";

const getLedger = vi.fn();
vi.mock("../../modules/payment/ledger.service", () => ({ getPaymentLedger: (p?: unknown) => getLedger(p) }));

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
const page = (transactions: LedgerEntry[], nextCursor: string | null = null): LedgerPage => ({ totals, transactions, nextCursor });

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
    expect(getLedger).toHaveBeenCalledWith({ limit: 20 });
  });

  it("filters by kind, starting again from the first page", async () => {
    getLedger.mockResolvedValueOnce(page([entry()])).mockResolvedValueOnce(page([entry({ id: "r1", type: "refund", note: "Refund" })]));
    render(<PaymentLedger />);
    await screen.findByTestId("ledger-list");
    fireEvent.click(screen.getByRole("tab", { name: "Refunds" }));
    await waitFor(() => expect(getLedger).toHaveBeenLastCalledWith({ type: "refund", limit: 20 }));
    expect(await screen.findByText(/Refund · Asha Driver/)).toBeTruthy();
  });

  it("moves page by page: Next reads the next cursor and shows only that page; Previous goes back to the page before", async () => {
    getLedger
      .mockResolvedValueOnce(page([entry()], "CUR1"))
      .mockResolvedValueOnce(page([entry({ id: "t0", note: "Older" }), entry({ id: "t00", note: "Older still" })], "CUR2"))
      .mockResolvedValueOnce(page([entry()], "CUR1"));
    render(<PaymentLedger />);
    await screen.findByTestId("ledger-list");
    expect(screen.getByText("Page 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(getLedger).toHaveBeenLastCalledWith({ cursor: "CUR1", limit: 20 }));
    await waitFor(() => expect(screen.getByTestId("ledger-list").querySelectorAll("li")).toHaveLength(2));
    expect(screen.getByText("Page 2")).toBeTruthy();
    expect(screen.getByText(/Older still/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    await waitFor(() => expect(getLedger).toHaveBeenLastCalledWith({ cursor: undefined, limit: 20 }));
    await waitFor(() => expect(screen.getByText("Page 1")).toBeTruthy());
  });

  it("has no Next on the last page", async () => {
    getLedger.mockResolvedValueOnce(page([entry()], null));
    render(<PaymentLedger />);
    await screen.findByTestId("ledger-list");
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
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
