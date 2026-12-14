import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AxiosError } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttentionItem, AttentionList } from "../../modules/payment/payment.types";
import PaymentsAttention from "./PaymentsAttention";

const { notifyMock, getList, writeOff } = vi.hoisted(() => ({ notifyMock: { success: vi.fn(), error: vi.fn(), info: vi.fn() }, getList: vi.fn(), writeOff: vi.fn() }));
vi.mock("../../lib/notify", () => ({ notify: notifyMock }));
vi.mock("../../modules/payment/payment.service", () => ({ getPaymentsNeedingAttention: getList, writeOffPayment: writeOff }));
vi.mock("../../modules/wallet/services/wallet.service", () => ({ formatRupees: (p: number) => `₹${(p / 100).toFixed(2)}` }));
// The ledger section has its own tests (PaymentLedger.test.tsx); here it just loads empty.
vi.mock("../../modules/payment/ledger.service", () => ({
  getPaymentLedger: vi.fn().mockResolvedValue({ totals: { creditsPaise: 0, debitsPaise: 0, topUpsPaise: 0, refundsPaise: 0, earningsPaise: 0 }, transactions: [], nextCursor: null }),
}));

const item = (o: Partial<AttentionItem> = {}): AttentionItem => ({
  kind: "booking",
  id: "b1",
  reference: "BKG-AAAA1111",
  driverName: "Asha Driver",
  stationName: "Hub One",
  payment: { status: "unpaid", amountDuePaise: 12_000, revision: 0, corrections: 0 },
  awaitingSince: "2026-12-10T05:00:00.000Z",
  canWriteOff: true,
  ...o,
});
const list = (items: AttentionItem[], truncated = false): AttentionList => ({ items, truncated });
const apiError = (status: number, message: string) => new AxiosError(message, "ERR_BAD_REQUEST", undefined, undefined, { status, data: { message } } as never);
const REASON = "Driver cannot pay; confirmed by phone";

describe("admin: payments needing attention", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getList.mockResolvedValue(
      list([
        item(),
        item({
          kind: "walk_in",
          id: "w1",
          reference: undefined,
          driverName: "Ben Driver",
          stationName: "Hub Two",
          payment: { status: "processing", amountDuePaise: 5_000, revision: 1, corrections: 1 },
          canWriteOff: false,
          writeOffBlockedReason: "payment_in_progress",
          processingSince: "2026-12-10T06:00:00.000Z",
        }),
      ]),
    );
  });

  it("lists bookings and walk-ins with type, driver, station, state, amount and times", async () => {
    render(<PaymentsAttention />);
    const rows = await screen.findAllByTestId("attention-item");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toMatch(/Booking BKG-AAAA1111 · Hub One/);
    expect(rows[0]!.textContent).toMatch(/Asha Driver/);
    expect(rows[0]!.textContent).toMatch(/₹120.00 due/);
    expect(rows[0]!.textContent).toMatch(/Unpaid/);
    expect(rows[0]!.textContent).toMatch(/Waiting since/);
    expect(rows[1]!.textContent).toMatch(/Walk-in · Hub Two/);
    expect(rows[1]!.textContent).toMatch(/Payment processing/);
    expect(rows[1]!.textContent).toMatch(/payment started/);
    expect(rows[1]!.textContent).toMatch(/corrected 1 time(?!s)/);
  });

  it("offers Write off only where the server allows it, and says why not otherwise", async () => {
    render(<PaymentsAttention />);
    const rows = await screen.findAllByTestId("attention-item");
    expect(within(rows[0]!).getByRole("button", { name: "Write off" })).toBeTruthy();
    expect(within(rows[1]!).queryByRole("button", { name: "Write off" })).toBeNull();
    expect(rows[1]!.textContent).toMatch(/payment is being processed/);
  });

  it("a prepaid booking is not offered a write-off and is explained", async () => {
    getList.mockResolvedValue(list([item({ canWriteOff: false, writeOffBlockedReason: "prepaid_needs_review" })]));
    render(<PaymentsAttention />);
    expect((await screen.findByTestId("attention-item")).textContent).toMatch(/needs a manual review/);
  });

  it("shows an empty state, a truncation notice, and a load error", async () => {
    getList.mockResolvedValueOnce(list([]));
    const { unmount } = render(<PaymentsAttention />);
    expect(await screen.findByText("Nothing is waiting for payment.")).toBeTruthy();
    unmount();
    getList.mockResolvedValueOnce(list([item()], true));
    const second = render(<PaymentsAttention />);
    expect(await screen.findByText(/Only the oldest sessions are listed/)).toBeTruthy();
    second.unmount();
    getList.mockRejectedValueOnce(apiError(500, "Could not load."));
    render(<PaymentsAttention />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not load/);
  });

  it("a write-off asks for confirmation, explains it, and needs a reason of at least 10 characters", async () => {
    render(<PaymentsAttention />);
    fireEvent.click(await screen.findByRole("button", { name: "Write off" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/closes the ₹120.00 energy amount for Asha Driver without charging them/);
    expect(dialog.textContent).toMatch(/station is not paid for the energy/);
    const confirm = within(dialog).getByRole("button", { name: "Write off" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Reason for the write-off"), { target: { value: "too short" } });
    expect(confirm.disabled).toBe(true);
    expect(dialog.textContent).toMatch(/at least 10 characters/);
    fireEvent.change(within(dialog).getByLabelText("Reason for the write-off"), { target: { value: REASON } });
    expect(confirm.disabled).toBe(false);
    expect(writeOff).not.toHaveBeenCalled();
  });

  it("cancelling the confirmation writes nothing", async () => {
    render(<PaymentsAttention />);
    fireEvent.click(await screen.findByRole("button", { name: "Write off" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(writeOff).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("a confirmed write-off sends the kind, id and reason, then reports success and refreshes the list", async () => {
    writeOff.mockResolvedValue(undefined);
    getList.mockResolvedValueOnce(list([item()])).mockResolvedValue(list([]));
    render(<PaymentsAttention />);
    fireEvent.click(await screen.findByRole("button", { name: "Write off" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for the write-off"), { target: { value: `  ${REASON}  ` } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Write off" }));
    await waitFor(() => expect(writeOff).toHaveBeenCalledWith("booking", "b1", REASON));
    await waitFor(() => expect(notifyMock.success).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Nothing is waiting for payment.")).toBeTruthy();
    expect(getList).toHaveBeenCalledTimes(2);
  });

  it("success is not shown before the server answers, and double clicks send once", async () => {
    let done!: () => void;
    writeOff.mockReturnValue(new Promise<void>((r) => (done = r)));
    render(<PaymentsAttention />);
    fireEvent.click(await screen.findByRole("button", { name: "Write off" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for the write-off"), { target: { value: REASON } });
    const confirm = within(dialog).getByRole("button", { name: "Write off" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(writeOff).toHaveBeenCalledTimes(1);
    expect(notifyMock.success).not.toHaveBeenCalled();
    done();
    await waitFor(() => expect(notifyMock.success).toHaveBeenCalledTimes(1));
  });

  it("a conflict (already processing, paid or written off) is shown, no success is claimed, and the list is read again", async () => {
    writeOff.mockRejectedValue(apiError(409, "A payment is being processed for this session. Try again in a moment."));
    render(<PaymentsAttention />);
    fireEvent.click(await screen.findByRole("button", { name: "Write off" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for the write-off"), { target: { value: REASON } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Write off" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/being processed/);
    expect(notifyMock.success).not.toHaveBeenCalled();
    expect(getList).toHaveBeenCalledTimes(2);
  });

  it("does not poll: one read on open, another only when asked", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<PaymentsAttention />);
    await screen.findAllByTestId("attention-item");
    vi.advanceTimersByTime(10 * 60_000);
    expect(getList).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh payments" }));
    await waitFor(() => expect(getList).toHaveBeenCalledTimes(2));
    vi.useRealTimers();
  });
});
