/*
 * The walk-in cards (Phase 6f): every state of a request's card, drawn from the agent service's own request shape. Details are only
 * what the server sent; the wording never says the owner accepted, a charger was chosen, charging started or a fee was taken; Approve
 * and Reject exist only while the request waits for the driver; and the booking card is untouched.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookingAction, sentWalkIn, walkInAction, WALK_IN_AVAILABILITY_NOTICE, WALK_IN_NOTICE } from "../../test/data";
import type { WalkInAction } from "../../types";
import { AgentActionCard } from "./AgentCards";
import { ReviewWalkInButton } from "./ReviewWalkInButton";
import { WalkInProposalCard } from "./WalkInProposalCard";
import { walkInView } from "./walkIn";

const withRouter = (ui: ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);
const handlers = () => ({ onApprove: vi.fn(), onReject: vi.fn(), onReviewAgain: vi.fn() });
const proposed = walkInAction();
const NOW = Date.parse(proposed.expiresAt) - 272_000; // 4:32 left

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function showCard(action: WalkInAction, extra: Partial<Parameters<typeof WalkInProposalCard>[0]> = {}) {
  const h = handlers();
  withRouter(<WalkInProposalCard action={action} {...h} {...extra} />);
  return h;
}
const view = () => document.querySelector("[data-view]")!.getAttribute("data-view");
const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent);
const card = () => screen.getByRole("region", { name: /^Walk-in request/ });
const text = () => card().textContent ?? "";

describe("which view a request shows: from its status only", () => {
  const failure = (code: string) => ({ stage: "before_create" as const, code, message: "x" });
  it("covers every status the server sends", () => {
    const cases: [WalkInAction, string][] = [
      [proposed, "review"],
      [{ ...proposed, status: "approving" }, "processing"],
      [sentWalkIn(), "succeeded"],
      [{ ...proposed, status: "outcome_unknown", failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "x" } }, "unknown"],
      [{ ...proposed, status: "expired" }, "expired"],
      [{ ...proposed, status: "stale", failure: failure("DETAILS_CHANGED") }, "details_changed"],
      [{ ...proposed, status: "stale", failure: failure("CAR_UNAVAILABLE") }, "unavailable"],
      [{ ...proposed, status: "stale", failure: failure("STATION_UNAVAILABLE") }, "unavailable"],
      [{ ...proposed, status: "stale", failure: failure("CONNECTOR_MISMATCH") }, "unavailable"],
      [{ ...proposed, status: "failed_before_create", failure: failure("ALREADY_ACTIVE") }, "already_active"],
      [{ ...proposed, status: "failed_before_create", failure: failure("UPSTREAM_UNAVAILABLE") }, "failed"],
      [{ ...proposed, status: "rejected" }, "rejected"],
      [{ ...proposed, status: "superseded" }, "superseded"],
      [{ ...proposed, status: "cancelled" }, "cancelled"],
    ];
    for (const [a, v] of cases) expect([a.status, a.failure?.code, walkInView(a, { expired: false })]).toEqual([a.status, a.failure?.code, v]);
    expect(walkInView(proposed, { expired: true })).toBe("expired");
    expect(walkInView(proposed, { op: "approve", expired: false })).toBe("processing");
  });

  it("a request that succeeded after an unknown outcome still carries that failure: its status decides", () => {
    const reconciled = sentWalkIn({ failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "Checking…" } });
    expect(walkInView(reconciled, { expired: false })).toBe("succeeded");
  });
});

describe("the request waiting for the driver", () => {
  it("shows what the server read: station, car, connector, price, owner's status, recorded chargers and when they were checked", () => {
    showCard(proposed);
    const c = within(card());
    expect(view()).toBe("review");
    expect(c.getByText("Marine Drive Hub")).toBeTruthy();
    expect(c.getByText("Nexon (KL-07-AB-1) · CCS2")).toBeTruthy();
    expect(text()).toContain("₹12.00/kWh");
    expect(text()).toMatch(/2 chargers of 3 · 1 with no session or booking recorded/);
    expect(text()).toMatch(/Owner reports/);
    const chargers = c.getByRole("list", { name: "Chargers that fit your car" });
    expect(
      within(chargers)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["CCS2 · 50 kW · DCNo session or booking recorded", "CCS2 · 30 kW · DCSession recorded (in use)"]);
    expect(text()).toMatch(/Records checked .* IST/);
  });

  it("says the lifecycle in the server's words: a request is sent, the owner decides, nothing is charged now, EV Spot's records are not live", () => {
    showCard(proposed);
    expect(text()).toContain(WALK_IN_NOTICE);
    expect(text()).toContain(WALK_IN_AVAILABILITY_NOTICE);
    expect(text()).toMatch(/not confirmed until the owner accepts/);
    expect(text()).toMatch(/you pay the exact energy after charging/);
  });

  it("shows the server's warnings, and still offers Approve (the owner decides)", () => {
    const w = [
      "The owner reports this station as busy. You can still ask: the owner decides.",
      "EV Spot has no free charger that fits your car recorded right now. You can still ask: the owner decides.",
    ];
    showCard({ ...proposed, warnings: w, walkIn: { ...proposed.walkIn, ownerReportedStatus: "busy" } });
    for (const line of w) expect(text()).toContain(line);
    expect(buttons()).toEqual(["Approve", "Reject"]);
  });

  it("has no booking fee, wallet, charger pick, slot or estimate: none exists for a walk-in", () => {
    showCard(proposed);
    expect(text()).not.toMatch(/wallet|booking fee|slot|estimate|₹\d+\.\d\d(?!\/kWh)/i);
    expect(text()).not.toMatch(/\bcharger \d|EVS-/);
  });

  it("counts down the server's deadline: Approve within 4:32, then 4:31", () => {
    showCard(proposed);
    expect(text()).toContain("Approve within 4:32");
    act(() => void vi.advanceTimersByTime(1000));
    expect(text()).toContain("Approve within 4:31");
  });

  it("Approve and Reject call the handlers with the request's id, once each press", () => {
    const h = showCard(proposed);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(h.onApprove).toHaveBeenCalledWith(proposed.id);
    expect(h.onReject).toHaveBeenCalledWith(proposed.id);
    expect(h.onReviewAgain).not.toHaveBeenCalled();
  });

  it("at the server's deadline the buttons go and the card says it timed out, with nothing requested", () => {
    showCard(proposed);
    act(() => void vi.advanceTimersByTime(273_000));
    expect(view()).toBe("expired");
    expect(buttons()).toEqual(["Review again"]);
    expect(text()).toMatch(/timed out\. Nothing was requested/);
  });

  it("an Approve being sent turns both buttons off and says so; a Reject says so too", () => {
    const { unmount } = render(
      <MemoryRouter>
        <WalkInProposalCard action={proposed} op="approve" {...handlers()} />
      </MemoryRouter>,
    );
    expect(view()).toBe("processing");
    expect(text()).toContain("Sending your walk-in request…");
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(true);
    unmount();
    showCard(proposed, { op: "reject" });
    expect(text()).toContain("Rejecting…");
  });

  it("a refusal of the latest Approve is shown with the server's message", () => {
    showCard(proposed, { error: { kind: "unknown", message: "This request can no longer be approved.", retryable: false, toastShown: false } });
    expect(within(card()).getByRole("alert").textContent).toBe("This request can no longer be approved.");
  });

  it("a station without a name still gets a card; a missing snapshot shows only what is there", () => {
    showCard({ ...proposed, walkIn: { stationId: proposed.walkIn.stationId, carId: proposed.walkIn.carId } });
    expect(screen.getByRole("region", { name: "Walk-in request" })).toBeTruthy();
    expect(text()).not.toMatch(/₹|Owner reports|Chargers that fit|Records checked/);
    expect(buttons()).toEqual(["Approve", "Reject"]);
  });
});

describe("after the driver approved", () => {
  it("a sent request says it was sent, that the owner must accept, and nothing more: not accepted, not charging, no fee", () => {
    showCard(sentWalkIn());
    expect(view()).toBe("succeeded");
    expect(buttons()).toEqual([]);
    expect(text()).toMatch(/Request sent to the station\. The owner still has to accept it and choose the charger/);
    expect(text()).toMatch(/doesn't start charging/);
    expect(text()).toMatch(/No booking fee is taken/);
    expect(text()).toMatch(/Follow it on the map/);
    // The card's own state text (not its header, which names the kind: "Charging now, no booking").
    const state = document.querySelector("[data-view]")!.textContent!;
    expect(state).not.toMatch(/accepted your|has accepted|was accepted|reserved a charger|Charging has started|charging now|confirmed|booked/i);
  });

  it("a sent request with no message from the server still says only what is true: sent, owner to accept", () => {
    const { result: _r, ...noResult } = sentWalkIn();
    void _r;
    showCard(noResult);
    expect(view()).toBe("succeeded");
    const state = document.querySelector("[data-view]")!.textContent!;
    expect(state).toMatch(/Request sent to the station\. The owner still has to accept it and choose the charger\./);
    expect(state).not.toMatch(/accepted your|reserved a charger|started|confirmed|booked/i);
  });

  it("an unknown outcome is not a failure and not a success; it says not to send it again", () => {
    showCard({ ...proposed, status: "outcome_unknown", failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "Checking whether your request went through…" } });
    expect(view()).toBe("unknown");
    expect(buttons()).toEqual([]);
    expect(text()).toMatch(/Checking whether your request went through/);
    expect(text()).toMatch(/Don't send it again/);
    expect(text()).not.toMatch(/Request sent|did not go through|failed|Nothing was requested/i);
    expect(screen.queryByRole("button", { name: /Review again|Approve/ })).toBeNull();
  });

  describe("an unknown outcome after the deadline", () => {
    const late: WalkInAction = {
      ...proposed,
      status: "outcome_unknown",
      expiresAt: new Date(NOW - 1000).toISOString(),
      failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "Checking whether your request went through…" },
    };

    it("says it is not sent again on its own, and offers one tap to send it", () => {
      const h = showCard(late);
      expect(view()).toBe("unknown");
      expect(buttons()).toEqual(["Send again"]);
      expect(text()).toMatch(/won't be sent again unless you ask/);
      expect(text()).toMatch(/nothing is requested twice/);
      expect(text()).not.toMatch(/Don't send it again|did not go through|Nothing was requested/i);
      expect(h.onApprove).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Send again" }));
      expect(h.onApprove).toHaveBeenCalledWith(late.id);
    });

    it("cannot be tapped twice while it is being sent", () => {
      const h = showCard(late, { op: "approve" });
      const button = screen.getByRole("button", { name: "Send again" }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
      expect(h.onApprove).not.toHaveBeenCalled();
    });

    it("the button appears when the deadline passes while the card is on screen", () => {
      showCard({ ...late, expiresAt: new Date(NOW + 5000).toISOString() });
      expect(buttons()).toEqual([]);
      act(() => void vi.advanceTimersByTime(6000));
      expect(buttons()).toEqual(["Send again"]);
    });
  });

  it("an approval in progress on the server (approving) shows as sending, with no buttons to press again", () => {
    showCard({ ...proposed, status: "approving" });
    expect(view()).toBe("processing");
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("requests that did not go through", () => {
  const stale = (code: string, message: string): WalkInAction => ({ ...proposed, status: "stale", failure: { stage: "before_create", code, message } });

  it("expired: nothing was requested; Review again makes a new request", () => {
    const h = showCard({ ...proposed, status: "expired" });
    expect(text()).toMatch(/timed out\. Nothing was requested/);
    fireEvent.click(screen.getByRole("button", { name: "Review again" }));
    expect(h.onReviewAgain).toHaveBeenCalledWith(proposed.id);
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
  });

  it("the price changed: the server's message, and a new request to review", () => {
    showCard(stale("DETAILS_CHANGED", "The station's price changed since you reviewed it. Please review the new request. Nothing was requested."));
    expect(view()).toBe("details_changed");
    expect(text()).toContain("The station's price changed since you reviewed it.");
    expect(buttons()).toEqual(["Review again"]);
  });

  it.each([
    ["CAR_UNAVAILABLE", "That car can't be used for a walk-in any more. Nothing was requested."],
    ["STATION_UNAVAILABLE", "That station can't take walk-in requests any more. Nothing was requested."],
    ["CONNECTOR_MISMATCH", "That station has no charger that fits your car's connector any more. Nothing was requested."],
  ])("%s: the server's message, and nothing to retry on this card", (code, message) => {
    showCard(stale(code, message));
    expect(view()).toBe("unavailable");
    expect(text()).toContain(message);
    expect(buttons()).toEqual([]);
  });

  it("already active: the server's message, pointing at the walk-in on the map", () => {
    showCard({
      ...proposed,
      status: "failed_before_create",
      failure: { stage: "before_create", code: "ALREADY_ACTIVE", message: "You already have a walk-in in progress. Finish or cancel it first: it is on the map. Nothing was requested." },
    });
    expect(view()).toBe("already_active");
    expect(text()).toContain("You already have a walk-in in progress.");
    expect(text()).toMatch(/Your current walk-in is on the map/);
    expect(buttons()).toEqual([]);
  });

  it("failed before it was sent: the server's message, as it wrote it", () => {
    showCard({
      ...proposed,
      status: "failed_before_create",
      failure: { stage: "before_create", code: "UPSTREAM_UNAVAILABLE", message: "EV Spot could not be reached, so the request was not sent. Nothing was requested." },
    });
    expect(view()).toBe("failed");
    expect(text()).toContain("EV Spot could not be reached, so the request was not sent. Nothing was requested.");
  });

  it.each([
    ["rejected", "You rejected this request. Nothing was requested."],
    ["superseded", "Replaced by a newer request. Nothing was requested from this one."],
    ["cancelled", "Cancelled. Nothing was requested."],
  ] as const)("%s", (status, line) => {
    showCard({ ...proposed, status });
    expect(text()).toContain(line);
    expect(buttons()).toEqual([]);
  });

  it("a Review again being prepared shows as busy", () => {
    showCard({ ...proposed, status: "expired" }, { reviewing: true });
    const b = screen.getByRole("button", { name: /Checking/ });
    expect((b as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the card is chosen by the request's kind", () => {
  const state = { ...handlers(), reviewing: false };
  it("a walk-in request gets the walk-in card, a booking request the booking card", () => {
    const { unmount } = withRouter(<AgentActionCard action={proposed} state={state} />);
    expect(screen.getByRole("region", { name: "Walk-in request: Marine Drive Hub" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Booking request/ })).toBeNull();
    unmount();
    withRouter(<AgentActionCard action={bookingAction("action-propose")} state={state} />);
    expect(screen.getByRole("region", { name: /^Booking request/ })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Walk-in request/ })).toBeNull();
  });
});

describe("Review walk-in request (the only way to ask for one)", () => {
  it("prepares a request for the chosen station and shows nothing else: it sends and charges nothing", async () => {
    vi.useRealTimers();
    const propose = vi.fn().mockResolvedValue(null);
    render(<ReviewWalkInButton stationId="s1" stationName="Marine Drive Hub" request={{ carSelected: true, propose }} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Review a walk-in request for Marine Drive Hub" })));
    expect(propose).toHaveBeenCalledWith("s1");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("with no car selected it is off and says why; nothing is asked", () => {
    const propose = vi.fn();
    render(<ReviewWalkInButton stationId="s1" stationName="Marine Drive Hub" request={{ carSelected: false, propose }} />);
    const b = screen.getByRole("button", { name: /Review a walk-in request/ }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(screen.getByText("Select the car you are charging on the map to ask for a walk-in.")).toBeTruthy();
    fireEvent.click(b);
    expect(propose).not.toHaveBeenCalled();
  });

  it("a refusal is shown with the agent service's own message, and the button works again", async () => {
    vi.useRealTimers();
    const propose = vi.fn().mockResolvedValue("That station can't take walk-in requests any more.");
    render(<ReviewWalkInButton stationId="s1" stationName="Marine Drive Hub" request={{ carSelected: true, propose }} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Review a walk-in request/ })));
    expect(screen.getByRole("alert").textContent).toBe("That station can't take walk-in requests any more.");
    expect((screen.getByRole("button", { name: /Review a walk-in request/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("a second press while one is being prepared asks once", async () => {
    vi.useRealTimers();
    let release!: (v: string | null) => void;
    const propose = vi.fn().mockReturnValue(new Promise<string | null>((r) => (release = r)));
    render(<ReviewWalkInButton stationId="s1" stationName="Marine Drive Hub" request={{ carSelected: true, propose }} />);
    const b = screen.getByRole("button", { name: /Review a walk-in request/ });
    fireEvent.click(b);
    fireEvent.click(b);
    expect(propose).toHaveBeenCalledTimes(1);
    await act(async () => release(null));
  });
});
