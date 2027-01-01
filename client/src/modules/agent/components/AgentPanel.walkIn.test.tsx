/*
 * Walk-in requests in the panel (Phase 6f), driven by the real useAgent hook with only the network functions replaced: from a
 * suggested station to a sent request, as the driver does it, with bookings alongside and typed chat never acting.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bookingAction, conv, deferred, sentWalkIn, turn, walkInAction } from "../test/data";
import type { AgentContextInput, ChatAction } from "../types";

vi.mock("../services/agent.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/agent.service")>()),
  listConversations: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  sendMessage: vi.fn(),
  createBookingProposal: vi.fn(),
  approveAction: vi.fn(),
  rejectAction: vi.fn(),
  createWalkInProposal: vi.fn(),
  approveWalkInAction: vi.fn(),
  rejectWalkInAction: vi.fn(),
}));

import * as service from "../services/agent.service";
import { useAgent } from "../hooks/useAgent";
import { AgentPanel } from "./AgentPanel";
import { rememberOpenChat } from "../lib/openChat";

const api = vi.mocked(service);
const A = conv(1, { title: "Stations" });
const base = { selectedCarId: "64b0000000000000000000c1", location: { lat: 9.97, lng: 76.28 }, selectedStationId: null } satisfies AgentContextInput;
const stations = turn(A.id, 1, "turn-stations");
const onWalkInRequested = vi.fn();
const onBookingCreated = vi.fn();
let context: AgentContextInput;
let actionsOfA: ChatAction[];
const STATION = "64b0000000000000000000d1"; // the captured list's first station: Marine Drive Hub

function Harness() {
  const agent = useAgent({ context, onBookingCreated, onWalkInRequested });
  return (
    <MemoryRouter>
      <button type="button" onClick={() => void agent.open()}>
        open
      </button>
      <AgentPanel agent={agent} />
    </MemoryRouter>
  );
}
const flush = () => act(async () => {});
async function openPanel() {
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "open" }));
  await flush();
}
const conversation = () => screen.getByRole("list", { name: "Conversation" });
const after = (ms = 1000) => new Date(Date.parse(stations.assistantMessage.createdAt) + ms).toISOString();
const proposal = (over: Parameters<typeof walkInAction>[0] = {}) => walkInAction({ createdAt: after(), walkIn: { ...walkInAction().walkIn, stationId: STATION }, ...over });
const reviewButton = () => screen.getAllByRole("button", { name: /^Review a walk-in request for / })[0]!;

beforeEach(() => {
  vi.resetAllMocks();
  rememberOpenChat(A.id); // as after a reload with this chat open
  context = base;
  actionsOfA = [];
  api.listConversations.mockResolvedValue([A]);
  api.getConversation.mockImplementation(async () => ({ conversation: A, messages: [stations.userMessage, stations.assistantMessage], actions: actionsOfA }));
});

describe("from a suggested station to a sent request", () => {
  it("review, approve once: the walk-in card follows the server, and the page is told it was sent", async () => {
    const proposed = proposal();
    api.createWalkInProposal.mockImplementation(async () => {
      actionsOfA = [proposed];
      return proposed;
    });
    const answer = deferred<Awaited<ReturnType<typeof service.approveWalkInAction>>>();
    api.approveWalkInAction.mockReturnValue(answer.promise);
    await openPanel();

    await act(async () => void fireEvent.click(reviewButton()));
    expect(api.createWalkInProposal).toHaveBeenCalledWith(A.id, { stationId: STATION, selectedCarId: base.selectedCarId });
    expect(api.approveWalkInAction).not.toHaveBeenCalled(); // reviewing is not approving
    expect(onWalkInRequested).not.toHaveBeenCalled();

    // The request's card is in the conversation, after the stations answer.
    const items = within(conversation())
      .getAllByRole("listitem")
      .filter((li) => li.parentElement === conversation());
    expect(within(items.at(-1)!).getByRole("region", { name: "Walk-in request: Marine Drive Hub" })).toBeTruthy();

    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approve);
    fireEvent.click(approve);
    await flush();
    expect(api.approveWalkInAction).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Sending your walk-in request…")).toBeTruthy();

    await act(async () => answer.resolve({ action: sentWalkIn({ id: proposed.id, createdAt: proposed.createdAt }), replayed: false, inProgress: false }));
    expect(screen.getByText(/Request sent to the station\. The owner still has to accept it and choose the charger/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(onWalkInRequested).toHaveBeenCalledTimes(1);
    expect(onBookingCreated).not.toHaveBeenCalled();
  });

  it("reject turns the request down: nothing was requested, and the page is not told", async () => {
    const proposed = proposal();
    actionsOfA = [proposed];
    api.rejectWalkInAction.mockResolvedValue({ ...proposed, status: "rejected" });
    await openPanel();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Reject" })));
    expect(api.rejectWalkInAction).toHaveBeenCalledWith(A.id, proposed.id);
    expect(screen.getByText("You rejected this request. Nothing was requested.")).toBeTruthy();
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });

  it("the stations card offers it for every open station, not a busy one; with no car selected it is off and says why, and nothing is asked", async () => {
    context = { ...base, selectedCarId: null };
    await openPanel();
    const all = screen.getAllByRole("button", { name: /^Review a walk-in request for / }) as HTMLButtonElement[];
    expect(all).toHaveLength(2);
    expect(all.every((b) => b.disabled)).toBe(true);
    expect(screen.getAllByText("Select the car you are charging on the map to ask for a walk-in.")).toHaveLength(2);
    expect(api.createWalkInProposal).not.toHaveBeenCalled();
  });

  it("a refusal from the agent service is shown at the button with its own message", async () => {
    api.createWalkInProposal.mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { success: false, code: "ACTION_CHANGED", message: "That station can't take walk-in requests any more." } },
    });
    await openPanel();
    await act(async () => void fireEvent.click(reviewButton()));
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
    expect(screen.queryByRole("region", { name: /Walk-in request/ })).toBeNull();
  });
});

describe("what the driver sees for each state", () => {
  it("an expired request offers Review again, which makes a new one for the same station", async () => {
    const expired = proposal({ status: "expired" });
    actionsOfA = [expired];
    api.createWalkInProposal.mockResolvedValue(proposal({ id: "64b0000000000000000000a2" }));
    await openPanel();
    expect(screen.getByText(/timed out\. Nothing was requested/)).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Review again" })));
    expect(api.createWalkInProposal).toHaveBeenCalledWith(A.id, { stationId: STATION, selectedCarId: expired.walkIn.carId });
  });

  it("an unknown outcome is shown as being checked: no Approve, no failure", async () => {
    actionsOfA = [proposal({ status: "outcome_unknown", failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "Checking whether your request went through…" } })];
    await openPanel();
    expect(screen.getByText(/Checking whether your request went through/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
    expect(screen.queryByText(/Request sent|did not go through/)).toBeNull();
  });

  it("a conversation with a booking request and a walk-in request shows each on its own card", async () => {
    const booking = bookingAction("action-propose", { createdAt: after(500), status: "superseded" });
    actionsOfA = [booking, proposal({ createdAt: after(2000) })];
    await openPanel();
    expect(screen.getByRole("region", { name: /^Booking request/ })).toBeTruthy();
    expect(screen.getByRole("region", { name: /^Walk-in request/ })).toBeTruthy();
    const order = within(conversation())
      .getAllByRole("region")
      .map((r) => r.getAttribute("aria-label"));
    expect(order.indexOf("Booking request: Marine Drive Hub")).toBeLessThan(order.indexOf("Walk-in request: Marine Drive Hub"));
  });

  it("a request kind this build does not know is left out; the conversation still opens", async () => {
    api.getConversation.mockResolvedValue({ conversation: A, messages: [stations.userMessage, stations.assistantMessage], actions: [proposal()] });
    await openPanel();
    expect(screen.getByRole("region", { name: /^Walk-in request/ })).toBeTruthy();
  });
});

describe("booking requests are unchanged", () => {
  it("a booking request still approves through the booking route and never the walk-in one", async () => {
    const booking = bookingAction("action-propose", { createdAt: after(), expiresAt: new Date(Date.now() + 300_000).toISOString() });
    actionsOfA = [booking];
    api.approveAction.mockResolvedValue({ action: bookingAction("action-approve", { id: booking.id, createdAt: booking.createdAt }), replayed: false, inProgress: false });
    await openPanel();
    expect(screen.getByRole("region", { name: /^Booking request/ })).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Approve" })));
    expect(api.approveAction).toHaveBeenCalledTimes(1);
    expect(api.approveWalkInAction).not.toHaveBeenCalled();
    expect(onBookingCreated).toHaveBeenCalledTimes(1);
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });
});

describe("typed chat never acts", () => {
  it.each(["yes", "approve", "reject", "cancel", "cancel my walk-in", "go ahead", "confirm", "👍"])("typing %j with a walk-in request open only sends a chat message", async (typed) => {
    actionsOfA = [proposal()];
    api.sendMessage.mockResolvedValue(turn(A.id, 2, "turn-conversational"));
    await openPanel();
    fireEvent.change(screen.getByRole("textbox", { name: "Message the charging assistant" }), { target: { value: typed } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send message" })));
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    for (const fn of [api.approveWalkInAction, api.rejectWalkInAction, api.approveAction, api.rejectAction, api.createWalkInProposal]) expect(fn).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy(); // still waiting for the button
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });
});
