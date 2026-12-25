/*
 * Booking requests in the panel (Phase 5f), driven by the real useAgent hook with only the network functions replaced, and
 * real captured responses as data: from a slot to an approved request, as the driver does it.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bookingAction, capturedActions, conv, deferred, turn } from "../test/data";
import type { AgentContextInput, BookingAction } from "../types";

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
}));

import * as service from "../services/agent.service";
import { useAgent } from "../hooks/useAgent";
import { AgentPanel } from "./AgentPanel";
import { rememberOpenChat } from "../lib/openChat";

const api = vi.mocked(service);
const A = conv(1, { title: "Slots" });
const context: AgentContextInput = { selectedCarId: "64b0000000000000000000c1", location: { lat: 9.97, lng: 76.28 }, selectedStationId: null };
const slots = turn(A.id, 1, "turn-slots");
const onBookingCreated = vi.fn();
let actionsOfA: BookingAction[];

function Harness() {
  const agent = useAgent({ context, onBookingCreated });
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

beforeEach(() => {
  vi.resetAllMocks();
  rememberOpenChat(A.id); // as after a reload with this chat open
  actionsOfA = [];
  api.listConversations.mockResolvedValue([A]);
  api.getConversation.mockImplementation(async () => ({ conversation: A, messages: [slots.userMessage, slots.assistantMessage], actions: actionsOfA }));
});

describe("from a slot to an approved request", () => {
  it("pick a slot, check the battery levels, review, approve once: the request card follows the server, and the map is told", async () => {
    const proposed = bookingAction("action-propose", {
      createdAt: new Date(Date.parse(slots.assistantMessage.createdAt) + 1000).toISOString(),
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });
    api.createBookingProposal.mockImplementation(async () => {
      actionsOfA = [proposed];
      return proposed;
    });
    const answer = deferred<Awaited<ReturnType<typeof service.approveAction>>>();
    api.approveAction.mockReturnValue(answer.promise);
    await openPanel();

    fireEvent.click(screen.getAllByRole("button", { name: /^Request / })[0]!);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Review booking" })));
    expect(api.createBookingProposal).toHaveBeenCalledWith(A.id, expect.objectContaining({ socCurrent: 20, socTarget: 80, selectedCarId: context.selectedCarId }));
    expect(api.approveAction).not.toHaveBeenCalled(); // reviewing is not approving

    // The request's card is in the conversation, after the slots answer.
    const items = within(conversation())
      .getAllByRole("listitem")
      .filter((li) => li.parentElement === conversation());
    expect(within(items.at(-1)!).getByRole("region", { name: "Booking request: Marine Drive Hub" })).toBeTruthy();

    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approve);
    fireEvent.click(approve);
    await flush();
    expect(api.approveAction).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => answer.resolve({ action: bookingAction("action-approve", { id: proposed.id, createdAt: proposed.createdAt }), replayed: false, inProgress: false }));
    expect(screen.getByText("Request sent (BKG-00000001). The station has not confirmed yet. ₹30 was taken from your wallet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(onBookingCreated).toHaveBeenCalledTimes(1);
  });

  it('typing "yes" while a request is open only sends a chat message: no approval is sent from the chat', async () => {
    actionsOfA = [bookingAction("action-propose", { expiresAt: new Date(Date.now() + 300_000).toISOString() })];
    api.sendMessage.mockResolvedValue(turn(A.id, 2, "turn-conversational"));
    await openPanel();
    fireEvent.change(screen.getByRole("textbox", { name: "Message the charging assistant" }), { target: { value: "yes" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send message" })));
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.approveAction).not.toHaveBeenCalled();
    expect(api.rejectAction).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy(); // still waiting for the button
  });

  it("a conversation's finished requests each show their own state, in time order among the messages", async () => {
    const all = capturedActions.mixed();
    const base = Date.parse(slots.userMessage.createdAt);
    // Requests made between the question and the answer, and after it.
    actionsOfA = all.map((a, i) => ({ ...a, createdAt: new Date(base + (i < 2 ? 500 + i : 60_000 + i)).toISOString() }));
    api.getConversation.mockImplementation(async () => ({
      conversation: A,
      messages: [slots.userMessage, { ...slots.assistantMessage, createdAt: new Date(base + 1000).toISOString() }],
      actions: actionsOfA,
    }));
    await openPanel();
    const rows = within(conversation())
      .getAllByRole("listitem")
      .filter((li) => li.parentElement === conversation())
      .map((li) => li.querySelector("[data-view]")?.getAttribute("data-view") ?? "message");
    // By time: the first two (given times before the answer) come between the question and the answer, the rest after it.
    expect(rows).toEqual(["message", "succeeded", "details_changed", "message", "slot_taken", "insufficient_balance", "superseded"]);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

describe("conversation without requests", () => {
  it("shows only its messages, and slots can be picked", async () => {
    await openPanel();
    expect(document.querySelector("[data-view]")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Request / }).length).toBeGreaterThan(0);
  });
});
