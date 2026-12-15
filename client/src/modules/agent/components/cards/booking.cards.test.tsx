/*
 * The booking cards (Phase 5f), drawn from real captured requests: every state of a request's card, buttons off while
 * processing, the server's deadline, the slot picker and its battery form. A card's state only ever comes from the request.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../../hooks/agentReducer";
import { bookingAction, capturedActions, turn } from "../../test/data";
import type { BookingAction, SlotsCard } from "../../types";
import { DEFAULT_SOC, proposalView, socProblem } from "./booking";
import { BookingProposalCard } from "./BookingProposalCard";
import { AgentActionCard } from "./AgentCards";
import { BookingSlotsCard, type SlotBooking } from "./BookingSlotsCard";
import { formatSlotTime } from "./format";

const withRouter = (ui: ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);
const handlers = () => ({ onApprove: vi.fn(), onReject: vi.fn(), onReviewAgain: vi.fn() });
const proposed = bookingAction("action-propose");
/** A moment inside the request's approval deadline (the captured one is in the past by now). */
const during = (a: BookingAction, secondsLeft = 272) => Date.parse(a.expiresAt) - secondsLeft * 1000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(during(proposed));
});
afterEach(() => {
  vi.useRealTimers();
});

function showCard(action: BookingAction, extra: Partial<Parameters<typeof BookingProposalCard>[0]> = {}) {
  const h = handlers();
  withRouter(<BookingProposalCard action={action} {...h} {...extra} />);
  return h;
}
const view = () => document.querySelector("[data-view]")!.getAttribute("data-view");
const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent);

describe("which view a request shows: from its status only", () => {
  it("covers every status the server sends", () => {
    const cases: [BookingAction, string][] = [
      [proposed, "review"],
      [{ ...proposed, status: "approving" }, "processing"],
      [bookingAction("action-approve"), "succeeded"],
      [bookingAction("action-approve-unknown"), "unknown"],
      [bookingAction("action-approve-slot-taken"), "slot_taken"],
      [bookingAction("action-approve-details-changed"), "details_changed"],
      [bookingAction("action-approve-insufficient"), "insufficient_balance"],
      [{ ...bookingAction("action-approve-insufficient"), failure: { stage: "before_create", code: "SLOT_TAKEN", message: "That charger slot is already booked. Nothing was booked." } }, "failed"],
      [bookingAction("action-reject"), "rejected"],
      [{ ...proposed, status: "expired" }, "expired"],
      [{ ...proposed, status: "superseded" }, "superseded"],
      [{ ...proposed, status: "cancelled" }, "cancelled"],
    ];
    for (const [a, v] of cases) expect([a.status, proposalView(a, { expired: false })]).toEqual([a.status, v]);
    // A proposal past the server's deadline, or with our own approve running.
    expect(proposalView(proposed, { expired: true })).toBe("expired");
    expect(proposalView(proposed, { expired: false, op: "approve" })).toBe("processing");
  });

  it("a request that succeeded after an unknown outcome still carries that failure: its status decides", () => {
    const reconciled = capturedActions.mixed()[0]!;
    expect([reconciled.status, reconciled.failure?.stage]).toEqual(["succeeded", "after_unknown"]);
    expect(proposalView(reconciled, { expired: false })).toBe("succeeded");
  });
});

describe("the request card", () => {
  it("review: every figure as the server gave it, the fee and wallet, not confirmed yet, the deadline, and Approve and Reject", () => {
    const h = showCard(proposed);
    expect(view()).toBe("review");
    const card = screen.getByRole("region", { name: "Booking request: Marine Drive Hub" });
    const t = card.textContent!;
    expect(t).toContain("EVS-d1-C1 · CCS2 · 50 kW");
    expect(t).toContain(`${formatSlotTime(proposed.booking.startsAt, "Asia/Kolkata")} – ${formatSlotTime(proposed.booking.endsAt!, "Asia/Kolkata")} IST`);
    expect(t).toContain("20% → 80%");
    expect(t).toContain("24 kWh");
    expect(t).toContain("₹432.00 at ₹18.00/kWh, paid after charging");
    expect(t).toContain("₹30.00, taken from your wallet when you approve");
    expect(t).toContain("₹120.00");
    expect(t).toContain(proposed.notice!);
    expect(t).toContain("it is not confirmed yet");
    expect(t).toContain("Approve within 4:32");
    expect(t).not.toMatch(/\b(booked|confirmed)\b(?! yet)/i);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(h.onApprove).toHaveBeenCalledWith(proposed.id);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(h.onReject).toHaveBeenCalledWith(proposed.id);
  });

  it("the deadline counts down, and when the server's expiresAt passes the buttons go and Review again appears", () => {
    vi.setSystemTime(during(proposed, 3));
    const h = showCard(proposed);
    expect(screen.getByText("Approve within 0:03")).toBeTruthy();
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByText("Approve within 0:02")).toBeTruthy();
    act(() => void vi.advanceTimersByTime(2000));
    expect(view()).toBe("expired");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText(/This request timed out\. Nothing was booked\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review again" }));
    expect(h.onReviewAgain).toHaveBeenCalledWith(proposed.id);
  });

  it.each([
    ["our own approve running", { op: "approve" as const }, proposed, "Sending your booking request…"],
    ["our own reject running", { op: "reject" as const }, proposed, "Rejecting…"],
    ["the server says it is being sent (e.g. after a refresh)", {}, { ...proposed, status: "approving" as const }, "Sending your booking request…"],
  ])("processing (%s): spinner, and both buttons off", (_l, extra, action, text) => {
    const h = showCard(action, extra);
    expect(view()).toBe("processing");
    expect(screen.getByRole("status").textContent).toContain(text);
    for (const name of ["Approve", "Reject"]) {
      const b = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(b.disabled).toBe(true);
      fireEvent.click(b);
    }
    expect(h.onApprove).not.toHaveBeenCalled();
    expect(h.onReject).not.toHaveBeenCalled();
  });

  it("a refused approve shows the server's reason on the card", () => {
    showCard(proposed, { error: { kind: "unknown", message: "The booking details changed. Please review the request again.", retryable: false, toastShown: false } });
    expect(screen.getByRole("alert").textContent).toBe("The booking details changed. Please review the request again.");
  });

  it("a wallet that may not cover the fee links to the wallet", () => {
    showCard(bookingAction("action-propose-low-balance"));
    expect(screen.getByText("(not enough for the fee)", { exact: false })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add money to your wallet" }).getAttribute("href")).toBe("/profile/wallet");
  });

  it("success: the server's own words (pending, not confirmed), the fee taken, and a link to My bookings", () => {
    const a = bookingAction("action-approve");
    showCard(a);
    expect(view()).toBe("succeeded");
    expect(screen.getByRole("status").textContent).toBe("Request sent (BKG-00000001). The station has not confirmed yet. ₹30 was taken from your wallet.");
    expect(screen.getByRole("link", { name: "My bookings" }).getAttribute("href")).toBe("/profile/bookings");
    expect(buttons()).toEqual([]);
  });

  it("the station rejected the booking after it was sent: its decision, the reason, the refund, and where the options are", () => {
    const a = bookingAction("action-approve", {
      result: {
        bookingId: "64b0000000000000000000b1",
        reference: "BKG-00000001",
        bookingStatus: "rejected",
        bookingFeePaise: 3000,
        ownerDecision: "station_rejected",
        ownerReason: "Charger 2 is under maintenance.",
        message: "The station rejected your booking request (BKG-00000001). ₹30 has been refunded to your wallet.",
      },
    });
    expect(proposalView(a, { expired: false })).toBe("owner_decided");
    showCard(a);
    expect(view()).toBe("owner_decided");
    expect(screen.getByRole("status").textContent).toBe("The station rejected your booking request (BKG-00000001). ₹30 has been refunded to your wallet.");
    expect(screen.getByText("Their reason: Charger 2 is under maintenance.")).toBeTruthy();
    expect(screen.getByText(/Your options are in the chat: another time at this station/)).toBeTruthy();
    expect(buttons()).toEqual([]);
  });

  it("unknown outcome: checking, never offered to send again, and never worded as a failure", () => {
    showCard(bookingAction("action-approve-unknown"));
    const card = screen.getByRole("region").textContent!;
    expect(screen.getByRole("status").textContent).toContain("Checking whether your request went through…");
    expect(card).not.toMatch(/nothing was (booked|charged)|did not go through|failed|was taken/i);
    expect(screen.getByRole("link", { name: "My bookings" }).getAttribute("href")).toBe("/profile/bookings");
    expect(buttons()).toEqual([]);
  });

  it("no status but proposed (within its deadline) offers Approve or Reject", () => {
    const others: BookingAction[] = [
      bookingAction("action-approve"),
      bookingAction("action-approve-unknown"),
      bookingAction("action-approve-slot-taken"),
      bookingAction("action-approve-details-changed"),
      bookingAction("action-approve-insufficient"),
      bookingAction("action-reject"),
      ...(["expired", "superseded", "cancelled"] as const).map((status) => ({ ...proposed, status })),
    ];
    for (const a of others) {
      const { unmount } = withRouter(<BookingProposalCard action={a} {...handlers()} />);
      expect([a.status, screen.queryByRole("button", { name: "Approve" }), screen.queryByRole("button", { name: "Reject" })]).toEqual([a.status, null, null]);
      unmount();
    }
  });

  it("is registered beside the message cards: AgentActionCard draws the request's own state", () => {
    const h = handlers();
    withRouter(<AgentActionCard action={proposed} state={{ ...h, reviewing: false }} />);
    expect(view()).toBe("review");
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(h.onApprove).toHaveBeenCalledWith(proposed.id);
  });

  it("slot taken: nothing was charged; pick another slot", () => {
    showCard(bookingAction("action-approve-slot-taken"));
    expect(screen.getByRole("status").textContent).toBe("That slot was taken. Nothing was charged.");
    expect(screen.getByText("Pick another slot from a free slots list.")).toBeTruthy();
    expect(buttons()).toEqual([]);
  });

  it("details changed: review the new request", () => {
    const h = showCard(bookingAction("action-approve-details-changed"));
    expect(screen.getByRole("status").textContent).toContain("Details changed since you reviewed them.");
    fireEvent.click(screen.getByRole("button", { name: "Review again" }));
    expect(h.onReviewAgain).toHaveBeenCalledTimes(1);
  });

  it("insufficient balance: the server's message and the wallet link", () => {
    const a = bookingAction("action-approve-insufficient");
    showCard(a);
    expect(screen.getByRole("status").textContent).toBe(a.failure!.message);
    expect(screen.getByRole("link", { name: "Add money to your wallet" }).getAttribute("href")).toBe("/profile/wallet");
  });

  it("failed: the server's message, which says nothing was booked only when that is certain, and where the bookings are", () => {
    showCard({ ...bookingAction("action-approve-insufficient"), failure: { stage: "before_create", code: "SLOT_TAKEN", message: "That charger slot is already booked. Nothing was booked." } });
    expect(screen.getByRole("status").textContent).toBe("That charger slot is already booked. Nothing was booked.");
    expect(screen.getByRole("link", { name: "My bookings" }).getAttribute("href")).toBe("/profile/bookings");
  });

  it.each([
    [bookingAction("action-reject"), "You rejected this request. Nothing was booked."],
    [{ ...proposed, status: "superseded" as const }, "Replaced by a newer request. Nothing was booked from this one."],
    [{ ...proposed, status: "cancelled" as const }, "Cancelled. Nothing was booked."],
    [{ ...proposed, status: "expired" as const }, "This request timed out. Nothing was booked. Review again to make a new request."],
  ])("%#: a finished request says so, with no Approve", (action, text) => {
    showCard(action);
    expect(screen.getByRole("status").textContent).toBe(text);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

/* ---------------- the slot picker and battery form ---------------- */

const slotsMessage = (): ChatMessage => ({ ...turn("000000000000000000000001", 1, "turn-slots").assistantMessage, delivery: "sent" });
const slotsCard = () => slotsMessage().cards.find((c) => c.type === "slots") as SlotsCard;

describe("the battery levels", () => {
  it.each([
    ["20", "80", null],
    ["0", "100", null],
    ["99", "100", null],
    ["", "80", "Enter both battery levels as whole numbers from 0 to 100."],
    ["20.5", "80", "Enter both battery levels as whole numbers from 0 to 100."],
    ["-5", "80", "Enter both battery levels as whole numbers from 0 to 100."],
    ["20", "101", "Battery levels go from 0 to 100."],
    ["80", "80", "The level to charge to must be above the current level."],
    ["90", "60", "The level to charge to must be above the current level."],
  ])("now %j, to %j: %s", (c, t, problem) => {
    expect(socProblem(c, t)).toBe(problem);
  });
});

describe("the slot picker", () => {
  const booking = (over: Partial<SlotBooking> = {}): SlotBooking & { propose: ReturnType<typeof vi.fn> } => ({ carSelected: true, propose: vi.fn(async () => null), ...over }) as never;

  it("without booking, or on a card that is not current, slots are only listed", () => {
    const card = slotsCard();
    const { unmount } = render(<BookingSlotsCard card={card} />);
    expect(screen.queryAllByRole("button")).toEqual([]);
    unmount();
    for (const staleness of ["superseded", "expired"] as const) {
      const b = booking();
      const r = render(<BookingSlotsCard card={card} staleness={staleness} booking={b} />);
      expect(screen.queryAllByRole("button")).toEqual([]);
      expect(b.propose).not.toHaveBeenCalled();
      r.unmount();
    }
  });

  it("picking a slot shows both battery levels (20 and 80 to start), and Review booking sends exactly what is shown", async () => {
    const card = slotsCard();
    const b = booking();
    render(<BookingSlotsCard card={card} booking={b} />);
    const slot = card.chargers[0]!.slots[0]!;
    const chip = screen.getAllByRole("button", { name: /^Request / })[0]!;
    fireEvent.click(chip);
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    const form = screen.getByRole("form");
    const now = within(form).getByLabelText("Battery now (%)") as HTMLInputElement;
    const to = within(form).getByLabelText("Charge to (%)") as HTMLInputElement;
    expect([now.value, to.value]).toEqual([String(DEFAULT_SOC.current), String(DEFAULT_SOC.target)]);
    expect(b.propose).not.toHaveBeenCalled(); // nothing is sent by picking
    fireEvent.change(to, { target: { value: "90" } });
    await act(async () => void fireEvent.click(within(form).getByRole("button", { name: "Review booking" })));
    expect(b.propose).toHaveBeenCalledTimes(1);
    expect(b.propose).toHaveBeenCalledWith({ stationId: card.stationId, chargerIndex: card.chargers[0]!.chargerIndex, startsAt: slot.startsAt, slotDate: card.date, socCurrent: 20, socTarget: 90 });
    expect(screen.queryByRole("form")).toBeNull(); // the request's own card takes over
  });

  it("Enter in a battery field sends nothing: only the Review booking button does", async () => {
    const b = booking();
    render(<BookingSlotsCard card={slotsCard()} booking={b} />);
    fireEvent.click(screen.getAllByRole("button", { name: /^Request / })[0]!);
    const field = screen.getByLabelText("Charge to (%)");
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter", code: "Enter" });
      fireEvent.submit(screen.getByRole("form"));
    });
    expect(b.propose).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Review booking" })));
    expect(b.propose).toHaveBeenCalledTimes(1);
  });

  it("invalid levels keep Review booking off and say why", () => {
    render(<BookingSlotsCard card={slotsCard()} booking={booking()} />);
    fireEvent.click(screen.getAllByRole("button", { name: /^Request / })[0]!);
    fireEvent.change(screen.getByLabelText("Charge to (%)"), { target: { value: "10" } });
    expect(screen.getByRole("alert").textContent).toBe("The level to charge to must be above the current level.");
    expect((screen.getByRole("button", { name: "Review booking" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("without a selected car the form says so and sends nothing", () => {
    const b = booking({ carSelected: false });
    render(<BookingSlotsCard card={slotsCard()} booking={b} />);
    fireEvent.click(screen.getAllByRole("button", { name: /^Request / })[0]!);
    expect(screen.getByRole("alert").textContent).toBe("Select the car you are charging on the map first.");
    expect((screen.getByRole("button", { name: "Review booking" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("the server's refusal stays in the form, which stays open", async () => {
    const b = booking({ propose: vi.fn(async () => "That slot is no longer available. Please pick another one.") });
    render(<BookingSlotsCard card={slotsCard()} booking={b} />);
    fireEvent.click(screen.getAllByRole("button", { name: /^Request / })[0]!);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Review booking" })));
    expect(screen.getByRole("alert").textContent).toBe("That slot is no longer available. Please pick another one.");
    expect(screen.getByRole("form")).toBeTruthy();
  });
});
