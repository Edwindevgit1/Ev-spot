import type { AgentConversation, AgentMessage, AgentTurn, ChatAction, MessageDraft, StationsCard } from "../types";
import type { AgentError } from "./agentErrors";

/*
 * The chat's state and every way it can change. Pure: no HTTP, no clock, no id generation. The hook (useAgent) does the
 * calls and passes in what it needs (request tokens, the message draft with its clientMessageId, the time).
 *
 * How late results are kept out of the wrong place:
 * - The driver looks at one "view" at a time: a not-yet-created new chat, or one conversation. `viewId` changes whenever that
 *   changes. Loading results carry the token of the load that asked, and are dropped unless that load is still the current one
 *   for the conversation on screen.
 * - A message being sent is a `PendingMessage`, kept apart from the loaded messages and found by its clientMessageId. Its result
 *   is applied only if it comes from the attempt currently recorded (requestId), and its messages are added to the screen only if
 *   that conversation is the one on screen. Otherwise the answer is not lost: the server has it, and opening that conversation
 *   loads it.
 * - Nothing is added twice: messages are de-duplicated by id, and a result for a message that is no longer pending is ignored.
 */

/** How many messages the agent service returns per page (its conversation service's PAGE). The API does not say whether there are more. */
export const MESSAGE_PAGE_SIZE = 50;

export type LoadStatus = "idle" | "loading" | "ready" | "error";

/** A message the driver is sending, or one that failed and is waiting for a retry. Never changes its clientMessageId. */
export interface PendingMessage {
  readonly clientMessageId: string;
  /** The draft sent on every attempt: same text, same clientMessageId. */
  readonly draft: MessageDraft;
  /** The attempt currently recorded. A result from another attempt is ignored. */
  requestId: number;
  /** The conversation it goes to; null until a new chat's conversation is created (which the first attempt does). */
  conversationId: string | null;
  /** For a message with no conversation yet: the view it was written in. */
  viewId: number;
  createdAt: string;
  status: "sending" | "failed";
  attempts: number;
  error: AgentError | null;
  /** Rate limits: do not retry before this time (epoch ms), if the server said how long to wait. */
  retryNotBefore: number | null;
}

export interface AgentState {
  isOpen: boolean;

  conversations: AgentConversation[];
  listStatus: LoadStatus;
  listLoadId: number;
  listError: AgentError | null;

  /** Changes on every switch of view (new chat, or another conversation). */
  viewId: number;
  /** The conversation on screen; null is a new chat that has no conversation until its first message is sent. */
  activeId: string | null;
  conversation: AgentConversation | null;
  /** The active conversation's messages from the server, oldest first. Pending messages are not in here (see selectVisibleMessages). */
  messages: AgentMessage[];
  messagesStatus: LoadStatus;
  messagesLoadId: number;
  /** The API does not say whether older messages exist: true when the last page was full. */
  hasMoreHistory: boolean;
  olderStatus: "idle" | "loading" | "error";
  olderLoadId: number;

  pending: PendingMessage[];
  /** The latest problem the driver should see (a failed load, a refused action). Failed sends show on their own message. */
  error: AgentError | null;
  /** Conversations deleted in this session, so a late result cannot bring one back into the list. */
  deletedIds: string[];
  /** Whether the choice "resume the latest conversation or start fresh" has been made (by the first open, or by the driver). */
  resumeDecided: boolean;

  /**
   * The active conversation's booking and walk-in requests, as the agent service last gave them, newest first. Their status is the only
   * source of what a booking card shows: nothing here works a status out.
   */
  actions: ChatAction[];
  /** Goes up whenever the requests change here (an answer arrived, or an approve or reject started), so a refresh that started earlier cannot put an older answer back. */
  actionsVersion: number;
  /** Reads of the requests in progress: the version when each started, by read id. Kept here so it is in dispatch order. */
  actionReads: Record<string, number>;
  /** An Approve or Reject being sent, by request id. Its buttons are off meanwhile. */
  actionOps: Record<string, "approve" | "reject">;
  /** Why the latest Approve or Reject of a request was refused, by request id. */
  actionErrors: Record<string, AgentError>;
}

export const createInitialState = (): AgentState => ({
  isOpen: false,
  conversations: [],
  listStatus: "idle",
  listLoadId: 0,
  listError: null,
  viewId: 0,
  activeId: null,
  conversation: null,
  messages: [],
  messagesStatus: "ready",
  messagesLoadId: 0,
  hasMoreHistory: false,
  olderStatus: "idle",
  olderLoadId: 0,
  pending: [],
  error: null,
  deletedIds: [],
  resumeDecided: false,
  actions: [],
  actionsVersion: 0,
  actionReads: {},
  actionOps: {},
  actionErrors: {},
});

export type AgentAction =
  | { type: "OPENED" }
  | { type: "CLOSED" }
  | { type: "LIST_LOAD_STARTED"; loadId: number }
  | { type: "LIST_LOADED"; loadId: number; conversations: AgentConversation[] }
  | { type: "LIST_FAILED"; loadId: number; error: AgentError }
  | { type: "NEW_CHAT_STARTED" }
  | { type: "CONVERSATION_OPENED"; conversationId: string; loadId: number }
  | { type: "MESSAGES_LOADED"; loadId: number; conversationId: string; conversation: AgentConversation; messages: AgentMessage[]; actions?: ChatAction[] }
  | { type: "CHAT_REFRESHED"; conversationId: string; conversation: AgentConversation; messages: AgentMessage[]; actions: ChatAction[] }
  | { type: "MESSAGES_FAILED"; loadId: number; conversationId: string; error: AgentError }
  | { type: "OLDER_LOAD_STARTED"; loadId: number; conversationId: string }
  | { type: "OLDER_LOADED"; loadId: number; conversationId: string; messages: AgentMessage[] }
  | { type: "OLDER_FAILED"; loadId: number; conversationId: string; error: AgentError }
  | { type: "SEND_STARTED"; requestId: number; draft: MessageDraft; createdAt: string }
  | { type: "CONVERSATION_CREATED"; clientMessageId: string; requestId: number; conversation: AgentConversation }
  | { type: "SEND_SUCCEEDED"; clientMessageId: string; requestId: number; turn: AgentTurn }
  | { type: "SEND_FAILED"; clientMessageId: string; requestId: number; error: AgentError; retryNotBefore?: number }
  | { type: "RETRY_STARTED"; clientMessageId: string; requestId: number }
  | { type: "PENDING_DISCARDED"; clientMessageId: string }
  | { type: "PENDING_MOVED_TO_NEW_CHAT"; clientMessageId: string }
  | { type: "DELETE_SUCCEEDED"; conversationId: string }
  | { type: "ERROR_SET"; error: AgentError }
  /** A read of the conversation's requests starts, and its answer (applied only if nothing changed here since it started). */
  | { type: "ACTIONS_READ_STARTED"; readId: number }
  | { type: "ACTIONS_REFRESHED"; conversationId: string; readId: number; actions: ChatAction[] }
  /** One request as the agent service now has it (a new proposal, or an answer). */
  | { type: "ACTION_UPSERTED"; conversationId: string; action: ChatAction }
  | { type: "APPROVE_STARTED"; conversationId: string; actionId: string }
  | { type: "APPROVE_SUCCEEDED"; conversationId: string; action: ChatAction }
  | { type: "APPROVE_FAILED"; conversationId: string; actionId: string; error: AgentError }
  | { type: "REJECT_STARTED"; conversationId: string; actionId: string }
  | { type: "REJECT_SUCCEEDED"; conversationId: string; action: ChatAction }
  | { type: "REJECT_FAILED"; conversationId: string; actionId: string; error: AgentError }
  | { type: "ERROR_DISMISSED" };

/* ---------------- helpers ---------------- */

/** Adds or replaces a conversation in the list, keeping the newest activity first. A deleted conversation is not added back. */
const upsertConversation = (list: AgentConversation[], c: AgentConversation, deleted: string[]): AgentConversation[] => {
  if (deleted.includes(c.id)) return list;
  const rest = list.filter((x) => x.id !== c.id);
  return [c, ...rest].sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
};

/** Messages with the ones already held kept out (by id), in the order given. */
const withoutKnown = (incoming: AgentMessage[], known: AgentMessage[]): AgentMessage[] => {
  const ids = new Set(known.map((m) => m.id));
  return incoming.filter((m) => !ids.has(m.id));
};

/** Does this pending message go to what is on screen? */
export const isForActiveView = (state: Pick<AgentState, "activeId" | "viewId">, p: Pick<PendingMessage, "conversationId" | "viewId">): boolean =>
  p.conversationId !== null ? p.conversationId === state.activeId : state.activeId === null && p.viewId === state.viewId;

export const selectActivePending = (state: AgentState): PendingMessage | null => state.pending.find((p) => isForActiveView(state, p)) ?? null;

/** A request as the agent service gave it, replacing the copy held: newest first. */
const upsertAction = (list: ChatAction[], a: ChatAction): ChatAction[] => [a, ...list.filter((x) => x.id !== a.id)].sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt));

const without = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  if (!(key in record)) return record;
  const { [key]: _drop, ...rest } = record;
  void _drop;
  return rest;
};

/** An approve or reject started, answered or refused, for the conversation on screen only (another one's answer is on the server). */
function actionOp(state: AgentState, action: AgentAction): AgentState {
  switch (action.type) {
    case "APPROVE_STARTED":
    case "REJECT_STARTED":
      if (action.conversationId !== state.activeId) return state;
      return {
        ...state,
        actionOps: { ...state.actionOps, [action.actionId]: action.type === "APPROVE_STARTED" ? "approve" : "reject" },
        actionErrors: without(state.actionErrors, action.actionId),
        actionsVersion: state.actionsVersion + 1,
      };
    case "APPROVE_SUCCEEDED":
    case "REJECT_SUCCEEDED":
      if (action.conversationId !== state.activeId) return state;
      return { ...state, actions: upsertAction(state.actions, action.action), actionOps: without(state.actionOps, action.action.id), actionsVersion: state.actionsVersion + 1 };
    case "APPROVE_FAILED":
    case "REJECT_FAILED":
      if (action.conversationId !== state.activeId) return state;
      return { ...state, actionOps: without(state.actionOps, action.actionId), actionErrors: { ...state.actionErrors, [action.actionId]: action.error } };
    default:
      return state;
  }
}

/** A new view: a new chat (conversationId null) or a conversation about to load. Everything of the old view is dropped; pending messages stay. */
const switchView = (state: AgentState, to: { activeId: string | null; conversation: AgentConversation | null }): AgentState => ({
  ...state,
  actions: [],
  actionsVersion: state.actionsVersion + 1,
  actionOps: {},
  actionErrors: {},
  viewId: state.viewId + 1,
  activeId: to.activeId,
  conversation: to.conversation,
  messages: [],
  messagesStatus: to.activeId ? "loading" : "ready",
  hasMoreHistory: false,
  olderStatus: "idle",
  error: null,
  resumeDecided: true,
});

/** A conversation that is gone: out of the list, and the driver is back at a new chat. */
const dropConversation = (state: AgentState, id: string): AgentState => ({
  ...state,
  conversations: state.conversations.filter((c) => c.id !== id),
  pending: state.pending.filter((p) => p.conversationId !== id),
});

/**
 * Whether a new message may be started now. One message at a time per conversation: nothing while one is being sent or waits
 * for a retry (a new message must not jump ahead of it), nothing while the history is loading or after it failed to load,
 * and nothing in a conversation the server has closed.
 */
export function canStartSend(state: AgentState): boolean {
  if (state.activeId !== null && state.messagesStatus !== "ready") return false;
  if (state.conversation?.status === "closed") return false;
  return selectActivePending(state) === null;
}

/* ---------------- the reducer ---------------- */

export function agentReducer(state: AgentState, action: AgentAction): AgentState {
  switch (action.type) {
    case "OPENED":
      return state.isOpen ? state : { ...state, isOpen: true };
    case "CLOSED":
      return state.isOpen ? { ...state, isOpen: false } : state;

    case "LIST_LOAD_STARTED":
      return { ...state, listStatus: "loading", listLoadId: action.loadId, listError: null };
    case "LIST_LOADED": {
      if (action.loadId !== state.listLoadId) return state;
      const fromServer = action.conversations.filter((c) => !state.deletedIds.includes(c.id));
      // A conversation made here after the list was asked for is not in that answer yet: keep the one on screen.
      const local = state.conversation && !fromServer.some((c) => c.id === state.conversation!.id) && !state.deletedIds.includes(state.conversation.id) ? [state.conversation] : [];
      return { ...state, conversations: [...fromServer, ...local], listStatus: "ready", listError: null };
    }
    case "LIST_FAILED":
      return action.loadId !== state.listLoadId ? state : { ...state, listStatus: "error", listError: action.error };

    case "NEW_CHAT_STARTED":
      return switchView(state, { activeId: null, conversation: null });

    case "CONVERSATION_OPENED":
      return {
        ...switchView(state, { activeId: action.conversationId, conversation: state.conversations.find((c) => c.id === action.conversationId) ?? null }),
        messagesLoadId: action.loadId,
      };

    case "CHAT_REFRESHED": {
      // The conversation on screen only, and not while a message is being sent or a booking request is being approved or rejected:
      // those keep their own state, and the refresh waits for them.
      const busy = state.pending.some((p) => p.conversationId === state.activeId && p.status === "sending") || Object.keys(state.actionOps).length > 0;
      if (action.conversationId !== state.activeId || state.messagesStatus !== "ready" || busy) return state;
      return {
        ...state,
        conversation: action.conversation,
        conversations: upsertConversation(state.conversations, action.conversation, state.deletedIds),
        messages: action.messages,
        hasMoreHistory: action.messages.length >= MESSAGE_PAGE_SIZE,
        actions: action.actions,
        actionsVersion: state.actionsVersion + 1,
      };
    }

    case "MESSAGES_LOADED": {
      if (action.conversationId !== state.activeId || action.loadId !== state.messagesLoadId) return state;
      return {
        ...state,
        conversation: action.conversation,
        conversations: upsertConversation(state.conversations, action.conversation, state.deletedIds),
        messages: action.messages,
        messagesStatus: "ready",
        hasMoreHistory: action.messages.length >= MESSAGE_PAGE_SIZE,
        error: null,
        actions: action.actions ?? [],
        actionsVersion: state.actionsVersion + 1,
      };
    }
    case "MESSAGES_FAILED": {
      if (action.conversationId !== state.activeId || action.loadId !== state.messagesLoadId) return state;
      // A conversation that is gone or is not this driver's: forget it and go to a new chat, saying why.
      if (action.error.kind === "not_found") return { ...switchView(dropConversation(state, action.conversationId), { activeId: null, conversation: null }), error: action.error };
      return { ...state, messagesStatus: "error", error: action.error };
    }

    case "OLDER_LOAD_STARTED":
      if (action.conversationId !== state.activeId || state.messagesStatus !== "ready" || state.olderStatus === "loading" || !state.hasMoreHistory) return state;
      return { ...state, olderStatus: "loading", olderLoadId: action.loadId };
    case "OLDER_LOADED": {
      if (action.conversationId !== state.activeId || action.loadId !== state.olderLoadId || state.olderStatus !== "loading") return state;
      return {
        ...state,
        messages: [...withoutKnown(action.messages, state.messages), ...state.messages],
        hasMoreHistory: action.messages.length >= MESSAGE_PAGE_SIZE,
        olderStatus: "idle",
      };
    }
    case "OLDER_FAILED":
      if (action.conversationId !== state.activeId || action.loadId !== state.olderLoadId || state.olderStatus !== "loading") return state;
      return { ...state, olderStatus: "error", error: action.error };

    case "SEND_STARTED": {
      if (!canStartSend(state)) return state;
      // The same message is never pending twice.
      if (state.pending.some((p) => p.clientMessageId === action.draft.clientMessageId)) return state;
      const pending: PendingMessage = {
        clientMessageId: action.draft.clientMessageId,
        draft: action.draft,
        requestId: action.requestId,
        conversationId: state.activeId,
        viewId: state.viewId,
        createdAt: action.createdAt,
        status: "sending",
        attempts: 1,
        error: null,
        retryNotBefore: null,
      };
      return { ...state, pending: [...state.pending, pending], error: null, resumeDecided: true };
    }

    case "CONVERSATION_CREATED": {
      const p = state.pending.find((x) => x.clientMessageId === action.clientMessageId);
      if (!p || p.requestId !== action.requestId || p.conversationId !== null) return state;
      const pending = state.pending.map((x) => (x === p ? { ...x, conversationId: action.conversation.id } : x));
      const next = { ...state, pending, conversations: upsertConversation(state.conversations, action.conversation, state.deletedIds) };
      // Still looking at the new chat this message was written in: it is now that conversation.
      if (state.activeId === null && state.viewId === p.viewId) return { ...next, activeId: action.conversation.id, conversation: action.conversation, messages: [], messagesStatus: "ready" };
      return next;
    }

    case "SEND_SUCCEEDED": {
      const p = state.pending.find((x) => x.clientMessageId === action.clientMessageId);
      if (!p || p.requestId !== action.requestId) return state; // already applied, or an older attempt
      const { turn } = action;
      const base = { ...state, pending: state.pending.filter((x) => x !== p), conversations: upsertConversation(state.conversations, turn.conversation, state.deletedIds) };
      if (state.activeId !== turn.conversation.id) return base;
      // The server's copies replace what is shown: no message is added twice, even if the same answer arrives again.
      const sent = [turn.userMessage, turn.assistantMessage];
      const sentIds = new Set(sent.map((m) => m.id));
      return { ...base, conversation: turn.conversation, messages: [...state.messages.filter((m) => !sentIds.has(m.id)), ...sent], messagesStatus: "ready" };
    }

    case "SEND_FAILED": {
      const p = state.pending.find((x) => x.clientMessageId === action.clientMessageId);
      if (!p || p.requestId !== action.requestId || p.status !== "sending") return state;
      let next: AgentState = {
        ...state,
        pending: state.pending.map((x) => (x === p ? { ...x, status: "failed" as const, error: action.error, retryNotBefore: action.retryNotBefore ?? null } : x)),
      };
      // The server says what the conversation is: closed to new messages, or gone.
      if (action.error.kind === "closed" && p.conversationId) {
        const patch = (c: AgentConversation) => (c.id === p.conversationId ? { ...c, status: "closed" as const } : c);
        next = { ...next, conversations: next.conversations.map(patch), conversation: next.conversation ? patch(next.conversation) : null };
      }
      if (action.error.kind === "not_found" && p.conversationId) next = { ...next, conversations: next.conversations.filter((c) => c.id !== p.conversationId) };
      return next;
    }

    case "RETRY_STARTED": {
      const p = state.pending.find((x) => x.clientMessageId === action.clientMessageId);
      if (!p || p.status !== "failed") return state; // not failed (already sending, or gone): nothing to retry
      return {
        ...state,
        pending: state.pending.map((x) => (x === p ? { ...x, status: "sending" as const, requestId: action.requestId, attempts: x.attempts + 1, error: null, retryNotBefore: null } : x)),
        error: null,
      };
    }

    case "PENDING_DISCARDED": {
      const p = state.pending.find((x) => x.clientMessageId === action.clientMessageId);
      return !p || p.status !== "failed" ? state : { ...state, pending: state.pending.filter((x) => x !== p) };
    }

    case "PENDING_MOVED_TO_NEW_CHAT": {
      const p = state.pending.find((x) => x.clientMessageId === action.clientMessageId);
      if (!p || p.status !== "failed") return state;
      const fresh = switchView(state, { activeId: null, conversation: null });
      // The message keeps its id (it was never stored in the old conversation); its first retry creates the new conversation.
      // The old conversation's refusal (closed, gone) does not apply to the new chat: it can be retried again.
      return { ...fresh, pending: fresh.pending.map((x) => (x === p ? { ...x, conversationId: null, viewId: fresh.viewId, error: null, retryNotBefore: null } : x)) };
    }

    case "DELETE_SUCCEEDED": {
      const gone = {
        ...dropConversation(state, action.conversationId),
        deletedIds: state.deletedIds.includes(action.conversationId) ? state.deletedIds : [...state.deletedIds, action.conversationId],
      };
      return state.activeId === action.conversationId ? switchView(gone, { activeId: null, conversation: null }) : gone;
    }

    case "ACTIONS_READ_STARTED":
      return { ...state, actionReads: { ...state.actionReads, [action.readId]: state.actionsVersion } };
    case "ACTIONS_REFRESHED": {
      // Only for the conversation on screen, and only if nothing changed here since the read started.
      const startedAt = state.actionReads[action.readId];
      const next = { ...state, actionReads: without(state.actionReads, String(action.readId)) };
      if (action.conversationId !== state.activeId || startedAt !== state.actionsVersion) return next;
      return { ...next, actions: action.actions };
    }
    case "ACTION_UPSERTED":
      if (action.conversationId !== state.activeId) return state;
      return { ...state, actions: upsertAction(state.actions, action.action), actionsVersion: state.actionsVersion + 1 };
    case "APPROVE_STARTED":
    case "APPROVE_SUCCEEDED":
    case "APPROVE_FAILED":
    case "REJECT_STARTED":
    case "REJECT_SUCCEEDED":
    case "REJECT_FAILED":
      return actionOp(state, action);

    case "ERROR_SET":
      return { ...state, error: action.error };
    case "ERROR_DISMISSED":
      return state.error ? { ...state, error: null } : state;
  }
}

/* ---------------- what the screen shows ---------------- */

/** A message as the chat shows it: the server's, or the driver's own that is still being sent or failed. */
export interface ChatMessage extends AgentMessage {
  delivery: "sent" | "sending" | "failed";
  clientMessageId?: string;
  error?: AgentError;
  retryNotBefore?: number | null;
}

/**
 * The active conversation's messages in order, with the driver's unsent ones last. The server's own copy of a message that is
 * still pending (stored as processing or failed, with the same text) is hidden, so it does not show twice.
 *
 * LIMITATION: this is a best-effort match, not message identity. The agent service's message DTO has no clientMessageId (only
 * id, role, text, createdAt, inputMode and status), so a stored message cannot be tied to its pending one exactly. Two unanswered
 * messages with identical text in one conversation could be confused; the effect is only which one is hidden. Nothing else
 * (sending, retrying, de-duplicating answers) relies on this match: those use the clientMessageId and the server's message ids.
 */
export function selectVisibleMessages(state: AgentState): ChatMessage[] {
  const mine = state.pending.filter((p) => isForActiveView(state, p));
  let server = state.messages;
  for (const p of mine) {
    if (p.conversationId === null) continue;
    const i = server.findLastIndex((m) => m.role === "user" && m.text === p.draft.text && (m.status === "processing" || m.status === "failed"));
    if (i >= 0) server = server.filter((_, j) => j !== i);
  }
  const local = mine.map<ChatMessage>((p) => ({
    id: `pending:${p.clientMessageId}`,
    role: "user",
    text: p.draft.text,
    createdAt: p.createdAt,
    inputMode: p.draft.inputMode,
    cards: [],
    cardIssues: [],
    delivery: p.status === "sending" ? "sending" : "failed",
    clientMessageId: p.clientMessageId,
    ...(p.error ? { error: p.error } : {}),
    retryNotBefore: p.retryNotBefore,
  }));
  return [...server.map<ChatMessage>((m) => ({ ...m, delivery: "sent" })), ...local];
}

export const selectCanSend = canStartSend;

/** The station list that "the second one" means: the latest stations card, if it has stations. */
export interface CurrentResults {
  messageId: string;
  card: StationsCard;
  /** The server's own expiry for the list (conversation.state.resultsExpiresAt); the client keeps no limit of its own. */
  expiresAt: string | null;
}

export function selectCurrentResults(state: AgentState): CurrentResults | null {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const m = state.messages[i]!;
    if (m.role !== "assistant") continue;
    const card = [...m.cards].reverse().find((c): c is StationsCard => c.type === "stations");
    if (card) return card.stations.length > 0 ? { messageId: m.id, card, expiresAt: state.conversation?.state.resultsExpiresAt ?? null } : null;
  }
  return null;
}

/** Whether a list expiry (from the server) has passed. The caller supplies the time. */
export const isExpired = (expiresAt: string | null, nowMs: number): boolean => expiresAt !== null && Date.parse(expiresAt) <= nowMs;

/* ---------------- booking requests ---------------- */

/** States in which a request is still open: waiting for the driver, being sent, or its outcome being checked. */
export const LIVE_ACTION_STATUSES: ReadonlySet<ChatAction["status"]> = new Set(["proposed", "approving", "outcome_unknown"]);

/** The conversation's open request, if any (the agent service keeps at most one). */
export const selectLiveAction = (state: AgentState): ChatAction | null => state.actions.find((a) => LIVE_ACTION_STATUSES.has(a.status)) ?? null;

/** Whether a request is being sent or its outcome checked by the agent service, so the conversation should be read again soon. */
export const selectActionsToCheck = (state: AgentState): boolean =>
  state.activeId !== null && Object.keys(state.actionOps).length === 0 && state.actions.some((a) => a.status === "approving" || a.status === "outcome_unknown");
