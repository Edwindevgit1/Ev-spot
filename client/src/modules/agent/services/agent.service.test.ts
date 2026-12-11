/*
 * The agent API calls, through the real shared axios client (services/api.ts) with only the network replaced, so the tests
 * see exactly what would go on the wire: path, method, body, timeout, credentials and the session header, and what the
 * shared interceptor does (refresh an expired session, replay the request). Responses are real captured agent-service
 * exchanges (../fixtures).
 */
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import api from "../../../services/api";
import { parseApiError, wasShown } from "../../../utils/apiError";
import { fixture, type Fixture } from "./fixtures/load";
import { AGENT_ERROR_CODES } from "../types";
import {
  AgentContractError,
  AgentInputError,
  buildAgentContext,
  createConversation,
  createMessageDraft,
  deleteConversation,
  getConversation,
  listConversations,
  MAX_MESSAGE_CHARS,
  MESSAGE_TIMEOUT_MS,
  newClientMessageId,
  sendMessage,
} from "./agent.service";

type Responder = (config: InternalAxiosRequestConfig) => Fixture | { status: number; body: unknown } | Error;

const original = api.defaults.adapter;
let seen: InternalAxiosRequestConfig[] = [];
let respond: Responder;

/** Answers from `respond`; a status of 400 or more is thrown like axios does. */
const adapter: AxiosAdapter = async (config) => {
  seen.push(config);
  const r = respond(config);
  if (r instanceof Error) throw r;
  const response = { data: r.body, status: r.status, statusText: "", headers: {}, config };
  if (r.status >= 400) throw new AxiosError(`Request failed with status code ${r.status}`, "ERR_BAD_RESPONSE", config, null, response);
  return response;
};

beforeEach(() => {
  seen = [];
  api.defaults.adapter = adapter;
});
afterEach(() => {
  api.defaults.adapter = original;
});

const sentBody = (c: InternalAxiosRequestConfig) => JSON.parse(String(c.data)) as Record<string, unknown>;
const CONTEXT = { selectedCarId: "64b0000000000000000000c1", location: { lat: 9.97, lng: 76.28, accuracyM: 18.5 }, selectedStationId: null };
const CID = "6b1a8adf17de7faf9917a50c";

describe("request paths, methods and parameters", () => {
  it("lists conversations with a limit (20 unless asked)", async () => {
    respond = () => fixture("conversation-list");
    await listConversations();
    await listConversations(5);
    expect(seen.map((c) => [c.method, c.url, c.params])).toEqual([
      ["get", "/agent/conversations", { limit: 20 }],
      ["get", "/agent/conversations", { limit: 5 }],
    ]);
  });

  it("creates a conversation with an empty body", async () => {
    respond = () => fixture("conversation-create");
    const c = await createConversation();
    expect([seen[0]!.method, seen[0]!.url, sentBody(seen[0]!)]).toEqual(["post", "/agent/conversations", {}]);
    expect(c.status).toBe("active");
  });

  it("gets a conversation, with an optional page cursor", async () => {
    respond = () => fixture("conversation-get");
    await getConversation(CID);
    await getConversation(CID, { before: "6b1a8adf17de7faf9917a50d" });
    expect(seen.map((c) => [c.method, c.url, c.params])).toEqual([
      ["get", `/agent/conversations/${CID}`, undefined],
      ["get", `/agent/conversations/${CID}`, { before: "6b1a8adf17de7faf9917a50d" }],
    ]);
  });

  it("deletes a conversation (204, nothing to read)", async () => {
    respond = () => fixture("conversation-delete");
    await expect(deleteConversation(CID)).resolves.toBeUndefined();
    expect([seen[0]!.method, seen[0]!.url]).toEqual(["delete", `/agent/conversations/${CID}`]);
  });

  it("encodes the id in the path, so an odd id cannot change the route", async () => {
    respond = () => fixture("conversation-get");
    await getConversation("a/../b?x=1");
    expect(seen[0]!.url).toBe("/agent/conversations/a%2F..%2Fb%3Fx%3D1");
  });
});

describe("the shared client's session handling is used as it is", () => {
  it("sends the session cookie (withCredentials) and the account in X-Session-Role", async () => {
    sessionStorage.setItem("ev_session_role", "64b000000000000000000001");
    respond = () => fixture("conversation-list");
    await listConversations();
    expect(seen[0]!.withCredentials).toBe(true);
    expect(seen[0]!.headers.get("X-Session-Role")).toBe("64b000000000000000000001");
  });
});

describe("sending a message", () => {
  it("posts the text, input mode, client message id and the context, to the conversation's messages route", async () => {
    respond = () => fixture("turn-stations");
    const draft = createMessageDraft("  Find charging stations for my car.  ", CONTEXT);
    const turn = await sendMessage(CID, draft);

    expect([seen[0]!.method, seen[0]!.url]).toEqual(["post", `/agent/conversations/${CID}/messages`]);
    expect(sentBody(seen[0]!)).toEqual({
      text: "Find charging stations for my car.",
      inputMode: "text",
      clientMessageId: draft.clientMessageId,
      context: { selectedCarId: "64b0000000000000000000c1", location: { lat: 9.97, lng: 76.28, accuracyM: 18.5 }, selectedStationId: null },
    });
    expect(turn.assistantMessage.cards.map((c) => c.type)).toEqual(["stations"]);
  });

  it("waits for the agent service's whole turn: the message timeout is 130 s, other calls keep the client default", async () => {
    expect(MESSAGE_TIMEOUT_MS).toBe(130_000);
    respond = (c) => (c.url?.endsWith("/messages") ? fixture("turn-stations") : fixture("conversation-list"));
    await sendMessage(CID, createMessageDraft("hi", CONTEXT));
    await listConversations();
    expect(seen[0]!.timeout).toBe(130_000);
    expect(seen[1]!.timeout).toBe(api.defaults.timeout);
    expect(seen[1]!.timeout).not.toBe(130_000);
  });

  it("passes an abort signal through", async () => {
    respond = () => fixture("turn-stations");
    const ctrl = new AbortController();
    await sendMessage(CID, createMessageDraft("hi", CONTEXT), { signal: ctrl.signal });
    expect(seen[0]!.signal).toBe(ctrl.signal);
  });

  it("returns the stored answer of a repeated send, marked as replayed", async () => {
    respond = () => fixture("turn-stations-replayed");
    const turn = await sendMessage(CID, createMessageDraft("Find charging stations for my car.", CONTEXT));
    expect(turn.replayed).toBe(true);
  });
});

describe("message ids and retries", () => {
  it("a draft gets one id, in the form the agent service accepts", () => {
    const d = createMessageDraft("hi", CONTEXT);
    expect(d.clientMessageId).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(Object.isFrozen(d)).toBe(true);
    expect(createMessageDraft("hi", CONTEXT).clientMessageId).not.toBe(d.clientMessageId);
  });

  it("a retry of the same draft sends the same id and the same text, however often", async () => {
    respond = () => new AxiosError("Network Error", "ERR_NETWORK", undefined, {});
    const draft = createMessageDraft("Find charging stations for my car.", CONTEXT);
    for (let i = 0; i < 3; i++) await expect(sendMessage(CID, draft)).rejects.toBeInstanceOf(AxiosError);
    const bodies = seen.map(sentBody);
    expect(new Set(bodies.map((b) => b.clientMessageId)).size).toBe(1);
    expect(bodies.every((b) => b.clientMessageId === draft.clientMessageId && b.text === draft.text)).toBe(true);
  });

  it("a retry sends the exact payload of the first attempt, context included, even if the map has changed since", async () => {
    respond = () => new AxiosError("Network Error", "ERR_NETWORK", undefined, {});
    const draft = createMessageDraft("Find charging stations for my car.", CONTEXT);
    await sendMessage(CID, draft).catch(() => {});
    // The map moves on (another car, another place, a station selected): a draft cannot pick that up.
    const later = { selectedCarId: "64b0000000000000000000c2", location: { lat: 10, lng: 76.3 }, selectedStationId: "64b0000000000000000000d2" };
    expect(later.selectedCarId).not.toBe(CONTEXT.selectedCarId);
    await sendMessage(CID, draft).catch(() => {});
    expect(seen.map((c) => c.data)).toEqual([seen[0]!.data, seen[0]!.data]); // byte-for-byte the same body
  });

  it("a draft is deeply frozen: its text, id and context cannot change after it was made", () => {
    const source = { selectedCarId: "c1", location: { lat: 9.97, lng: 76.28, accuracyM: 5 }, selectedStationId: null as string | null };
    const draft = createMessageDraft("hi there", source);
    expect([Object.isFrozen(draft), Object.isFrozen(draft.context), Object.isFrozen(draft.context.location)]).toEqual([true, true, true]);
    expect(() => {
      (draft.context.location as { lat: number }).lat = 1;
    }).toThrow(TypeError);
    // Changing the caller's own object afterwards does not reach the draft (it holds a copy).
    source.location.lat = 50;
    source.selectedCarId = "other";
    expect(draft.context).toEqual({ selectedCarId: "c1", location: { lat: 9.97, lng: 76.28, accuracyM: 5 }, selectedStationId: null });
  });

  it("a draft keeps an explicit selectedStationId: null", () => {
    const draft = createMessageDraft("hi there", { selectedCarId: null, location: null, selectedStationId: null });
    expect(draft.context).toEqual({ selectedStationId: null });
    expect("selectedStationId" in draft.context && draft.context.selectedStationId === null).toBe(true);
  });

  it("the id still comes out where crypto.randomUUID is missing (an insecure LAN address in development)", () => {
    const real = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", { value: { getRandomValues: real.getRandomValues.bind(real) }, configurable: true });
    try {
      const ids = new Set(Array.from({ length: 50 }, () => newClientMessageId()));
      expect(ids.size).toBe(50);
      for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: real, configurable: true });
    }
  });

  it("an expired session: the shared client refreshes it and replays the very same message request", async () => {
    let first = true;
    respond = (c) => {
      if (c.url === "/auth/refresh") return { status: 200, body: { success: true, message: "ok" } };
      if (first) {
        first = false;
        return fixture("error-unauthenticated");
      }
      return fixture("turn-stations");
    };
    const draft = createMessageDraft("Find charging stations for my car.", CONTEXT);
    const turn = await sendMessage(CID, draft);

    expect(seen.map((c) => c.url)).toEqual([`/agent/conversations/${CID}/messages`, "/auth/refresh", `/agent/conversations/${CID}/messages`]);
    expect(seen[2]!.data).toBe(seen[0]!.data); // the same body, so the same clientMessageId
    expect(seen[2]!.timeout).toBe(130_000);
    expect(turn.userMessage.text).toBe("Find charging stations for my car.");
  });
});

describe("the message the driver writes", () => {
  it("is trimmed", () => {
    expect(createMessageDraft("  hello  ", CONTEXT).text).toBe("hello");
  });
  it.each(["", "   ", "\n\t"])("refuses an empty message: %j", (t) => {
    expect(() => createMessageDraft(t, CONTEXT)).toThrow(AgentInputError);
  });
  it("allows 1000 characters and refuses 1001", () => {
    expect(createMessageDraft("x".repeat(MAX_MESSAGE_CHARS), CONTEXT).text).toHaveLength(1000);
    expect(() => createMessageDraft("x".repeat(MAX_MESSAGE_CHARS + 1), CONTEXT)).toThrow(/under 1000/);
  });
  it("remembers a voice message's input mode", () => {
    expect(createMessageDraft("hi", CONTEXT, "voice").inputMode).toBe("voice");
  });
});

describe("the context sent with a message", () => {
  it("carries the selected car, the location with its accuracy, and the selected station", () => {
    expect(buildAgentContext({ selectedCarId: "c1", location: { lat: 9.97, lng: 76.28, accuracyM: 12 }, selectedStationId: "s1" })).toEqual({
      selectedCarId: "c1",
      location: { lat: 9.97, lng: 76.28, accuracyM: 12 },
      selectedStationId: "s1",
    });
  });

  it("leaves out what the map does not have: no car, no location", () => {
    expect(buildAgentContext({ selectedCarId: null, location: null, selectedStationId: "s1" })).toEqual({ selectedStationId: "s1" });
  });

  it("leaves out a location that is not a real position, instead of making the whole message fail", () => {
    expect(buildAgentContext({ selectedCarId: null, location: { lat: Number.NaN, lng: 76 }, selectedStationId: null })).toEqual({ selectedStationId: null });
    expect(buildAgentContext({ selectedCarId: null, location: { lat: 9.9, lng: 76, accuracyM: Number.NaN }, selectedStationId: null })).toEqual({
      location: { lat: 9.9, lng: 76 },
      selectedStationId: null,
    });
  });

  it("sends an explicit null for 'no station selected': it clears the agent's earlier selection", () => {
    const wire = buildAgentContext({ selectedCarId: null, location: null, selectedStationId: null });
    expect(wire).toEqual({ selectedStationId: null });
    expect(wire.selectedStationId).toBeNull();
  });

  it("sends a selected station as its id, and an empty id as null (never as an empty string)", () => {
    expect(buildAgentContext({ selectedCarId: null, location: null, selectedStationId: "s1" })).toEqual({ selectedStationId: "s1" });
    expect(buildAgentContext({ selectedCarId: null, location: null, selectedStationId: "" })).toEqual({ selectedStationId: null });
  });

  it("always states the station: the property is never left out", () => {
    for (const station of [null, "s1"]) expect("selectedStationId" in buildAgentContext({ selectedCarId: "c1", location: { lat: 1, lng: 2 }, selectedStationId: station })).toBe(true);
  });

  it("the null really goes over the wire in the message body, and the agent service accepted it", async () => {
    respond = () => fixture("turn-station-deselected");
    await sendMessage(CID, createMessageDraft("Hello there!", { ...CONTEXT, selectedStationId: null }));
    expect((sentBody(seen[0]!).context as Record<string, unknown>).selectedStationId).toBeNull();
    const captured = fixture("turn-station-deselected");
    expect((captured.request.body as { context: { selectedStationId: unknown } }).context.selectedStationId).toBeNull();
    expect(captured.status).toBe(200);
    // The answer says nothing is selected any more.
    const turn = await sendMessage(CID, createMessageDraft("Hello there!", { ...CONTEXT, selectedStationId: null }));
    expect(turn.conversation.state.selectedStation).toBeUndefined();
  });

  it("a message with a station sends its id (and the captured answer remembers it)", async () => {
    respond = () => fixture("turn-station-selected");
    const turn = await sendMessage(CID, createMessageDraft("Check the chargers at the selected station.", { ...CONTEXT, selectedStationId: "64b0000000000000000000d2" }));
    expect((sentBody(seen[0]!).context as Record<string, unknown>).selectedStationId).toBe("64b0000000000000000000d2");
    expect(turn.conversation.state.selectedStation).toEqual({ stationId: "64b0000000000000000000d2", name: "Kaloor Budget" });
  });

  it("an id that is not an id is still refused by the agent service (captured 400)", () => {
    const f = fixture("error-bad-station-id");
    expect([f.status, (f.body as { errors: unknown }).errors]).toEqual([400, { "context.selectedStationId": "Must be an EV Spot id." }]);
  });
});

describe("errors reach the pages as the shared parseApiError shape", () => {
  it.each([
    ["error-validation-empty", 400, AGENT_ERROR_CODES.VALIDATION],
    ["error-bad-client-id", 400, AGENT_ERROR_CODES.VALIDATION],
    ["error-not-found", 404, AGENT_ERROR_CODES.NOT_FOUND],
    ["error-conversation-busy", 409, AGENT_ERROR_CODES.CONVERSATION_BUSY],
    ["error-conversation-closed", 409, AGENT_ERROR_CODES.CONVERSATION_CLOSED],
    ["error-rate-limited", 429, AGENT_ERROR_CODES.RATE_LIMITED],
    ["error-llm-unavailable", 503, AGENT_ERROR_CODES.LLM_UNAVAILABLE],
    ["error-internal", 500, AGENT_ERROR_CODES.INTERNAL],
  ])("%s: %i %s", async (name, status, code) => {
    const f = fixture(name);
    respond = () => f;
    const err = await sendMessage(CID, createMessageDraft("hi", CONTEXT)).catch((e: unknown) => e);
    const parsed = parseApiError(err);
    expect([parsed.status, parsed.code, parsed.message]).toEqual([status, code, (f.body as { message: string }).message]);
  });

  it("a network failure has no response and reads as the network message", async () => {
    respond = () => new AxiosError("Network Error", "ERR_NETWORK", undefined, {});
    const err = await sendMessage(CID, createMessageDraft("hi", CONTEXT)).catch((e: unknown) => e);
    expect(parseApiError(err).status).toBeUndefined();
  });
});

describe("the shared client's global error toast, as it applies to agent calls (no change made to it)", () => {
  // The interceptor toasts network failures and 5xx answers once and marks the error as shown. A page can read that mark
  // (wasShown) to show only a short inline retry instead of repeating the same text.
  it.each([
    ["a 503 (assistant unavailable)", () => fixture("error-llm-unavailable"), true],
    ["a 500", () => fixture("error-internal"), true],
    ["a network failure", () => new AxiosError("Network Error", "ERR_NETWORK", undefined, {}), true],
    ["a 409 (busy)", () => fixture("error-conversation-busy"), false],
    ["a 429 (rate limited)", () => fixture("error-rate-limited"), false],
    ["a 404", () => fixture("error-not-found"), false],
    ["a 400", () => fixture("error-validation-empty"), false],
  ])("%s: toast already shown = %s", async (_l, make, shown) => {
    respond = make as Responder;
    const err = await sendMessage(CID, createMessageDraft("hi", CONTEXT)).catch((e: unknown) => e);
    expect(wasShown(err)).toBe(shown);
  });
});

describe("answers that do not match their schema", () => {
  it("are an AgentContractError that names the call, never data", async () => {
    const f = fixture("turn-stations");
    delete (f.body as { data: { conversation?: unknown } }).data.conversation;
    respond = () => f;
    const err = await sendMessage(CID, createMessageDraft("hi", CONTEXT)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentContractError);
    expect((err as AgentContractError).endpoint).toBe("POST /conversations/:id/messages");
    expect((err as AgentContractError).issues[0]).toMatch(/^conversation:/);
  });

  it("a success with no data at all is refused too", async () => {
    respond = () => ({ status: 200, body: { success: true, message: "ok" } });
    await expect(listConversations()).rejects.toBeInstanceOf(AgentContractError);
    await expect(createConversation()).rejects.toBeInstanceOf(AgentContractError);
  });
});
