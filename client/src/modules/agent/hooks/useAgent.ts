import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  approveAction as approveActionRequest,
  approveWalkInAction as approveWalkInRequest,
  createBookingProposal,
  createConversation,
  createMessageDraft,
  createWalkInProposal,
  deleteConversation as deleteConversationRequest,
  getConversation,
  listConversations,
  rejectAction as rejectActionRequest,
  rejectWalkInAction as rejectWalkInRequest,
  sendMessage as sendMessageRequest,
} from "../services/agent.service";
import type { AgentContextInput, AgentConversation, BookingAction, BookingProposalInput, ChatAction, MessageDraft, WalkInAction } from "../types";
import { openChat, rememberOpenChat } from "../lib/openChat";
import { toAgentError, type AgentError } from "./agentErrors";
import { agentReducer, canStartSend, createInitialState, selectActionsToCheck, selectActivePending, selectCurrentResults, selectLiveAction, selectVisibleMessages } from "./agentReducer";

/**
 * How long to wait before reading the conversation again while a booking request is being sent or its outcome is being
 * checked. Reading it is what makes the agent service check an unknown outcome with EV Spot. It slows down to every 30 s.
 */
export const ACTION_CHECK_DELAYS_MS = [2000, 4000, 8000, 15_000, 30_000];

/** The answer to a "Review booking": the new request, or why there is none. */
export type ProposeResult = { ok: true; action: BookingAction } | { ok: false; error: AgentError };
/** The answer to a "Review walk-in request": the new request, or why there is none. */
export type WalkInProposeResult = { ok: true; action: WalkInAction } | { ok: false; error: AgentError };

/** Written here, not by the server: the map has no car selected, so nothing was sent. */
const NO_CAR: AgentError = { kind: "invalid_input", message: "Select the car you are charging on the map first.", retryable: false, toastShown: false };
const NO_CONVERSATION: AgentError = { kind: "invalid_input", message: "Open the conversation the slots are in first.", retryable: false, toastShown: false };
const NO_CONVERSATION_WALK_IN: AgentError = { kind: "invalid_input", message: "Open the conversation the station is in first.", retryable: false, toastShown: false };

/** Where a message goes, as a key: its conversation, or "new:<view>" for a new chat that has none yet. */
const targetOf = (conversationId: string | null, viewId: number): string => conversationId ?? `new:${viewId}`;

export interface UseAgentOptions {
  /**
   * What the map knows right now: the selected car, the position and the selected station (null when none). Read once, when a
   * new message is written, and then frozen into that message: a retry sends the context the message was written with, not the
   * map's current one. Nothing of it is stored.
   */
  context: AgentContextInput;
  /** The clock (epoch ms). For tests. */
  now?: () => number;
  /**
   * Called once when a booking request the driver approved in this session is made by EV Spot (straight away, or once an
   * unknown outcome is found to have succeeded), so the page can show the new booking. Not called for one already made before.
   */
  onBookingCreated?: (booking: { bookingId: string; reference?: string }) => void;
  /**
   * Called once when a walk-in request the driver approved in this session was sent to EV Spot (straight away, or once an
   * unknown outcome is found to have gone through), so the page can show the walk-in on the map. It only means the request was
   * sent: the owner has not accepted it. Not called for one already made before.
   */
  onWalkInRequested?: (walkIn: { walkInId: string }) => void;
}

/**
 * The charging assistant's conversation state for the driver's map page. Mount it where it outlives the panel (the map page):
 * closing the panel only hides it, and everything stays. It makes the calls, the reducer (agentReducer) keeps the state.
 *
 * - Opening loads the conversation list, and on the first open resumes the conversation this tab had open. After a
 *   sign-in there is none, so the chat is new.
 * - A new chat makes no conversation until the first message is sent.
 * - One message at a time per conversation. A failed message keeps its clientMessageId: retrying sends the same one.
 * - Results of loads and sends are matched to what is on screen, so a late one cannot change another conversation.
 */
export function useAgent({ context, now = Date.now, onBookingCreated, onWalkInRequested }: UseAgentOptions) {
  const [state, dispatch] = useReducer(agentReducer, undefined, createInitialState);

  // The latest state, context and clock for code that runs after an await. Set after each commit.
  const stateRef = useRef(state);
  const contextRef = useRef(context);
  const nowRef = useRef(now);
  const onBookingCreatedRef = useRef(onBookingCreated);
  const onWalkInRequestedRef = useRef(onWalkInRequested);
  useEffect(() => {
    stateRef.current = state;
    contextRef.current = context;
    nowRef.current = now;
    onBookingCreatedRef.current = onBookingCreated;
    onWalkInRequestedRef.current = onWalkInRequested;
  });

  const seq = useRef(0);
  const nextId = () => ++seq.current;
  /** Messages being sent right now, by target (a conversation id, or "new:<view>"). Blocks a second submit in the same tick. */
  const inFlight = useRef(new Set<string>());
  const controllers = useRef(new Set<AbortController>());
  const listLoading = useRef(false);
  /** Approve or Reject being sent, by request id: blocks a second click in the same tick, before the state shows it. */
  const actionsInFlight = useRef(new Set<string>());
  /** Conversations a "Review booking" or "Review walk-in request" is being sent for. */
  const proposing = useRef(new Set<string>());
  /** Requests the driver approved, or seen being sent or checked, in this session; and those already reported as made. */
  const watched = useRef(new Set<string>());
  const reported = useRef(new Set<string>());

  /** Reports a request that was being approved and is now made, once. Status comes from the agent service only. */
  const noteActions = useCallback((list: readonly ChatAction[]) => {
    for (const a of list) {
      if (a.status === "approving" || a.status === "outcome_unknown") watched.current.add(a.id);
      if (a.status !== "succeeded" || !a.result || !watched.current.has(a.id) || reported.current.has(a.id)) continue;
      reported.current.add(a.id);
      if (a.kind === "walk_in") onWalkInRequestedRef.current?.({ walkInId: a.result.walkInId });
      else onBookingCreatedRef.current?.({ bookingId: a.result.bookingId, ...(a.result.reference ? { reference: a.result.reference } : {}) });
    }
  }, []);

  useEffect(() => {
    const running = controllers.current;
    return () => {
      for (const c of running) c.abort();
    };
  }, []);

  /* ---------------- conversations and messages ---------------- */

  const openConversation = useCallback(
    async (conversationId: string) => {
      const loadId = nextId();
      dispatch({ type: "CONVERSATION_OPENED", conversationId, loadId });
      try {
        const { conversation, messages, actions } = await getConversation(conversationId);
        dispatch({ type: "MESSAGES_LOADED", loadId, conversationId, conversation, messages, actions });
        noteActions(actions);
      } catch (e) {
        dispatch({ type: "MESSAGES_FAILED", loadId, conversationId, error: toAgentError(e, nowRef.current()) });
      }
    },
    [noteActions],
  );

  const refreshList = useCallback(async () => {
    if (listLoading.current) return null;
    listLoading.current = true;
    const loadId = nextId();
    dispatch({ type: "LIST_LOAD_STARTED", loadId });
    try {
      const conversations = await listConversations();
      dispatch({ type: "LIST_LOADED", loadId, conversations });
      return conversations;
    } catch (e) {
      dispatch({ type: "LIST_FAILED", loadId, error: toAgentError(e, nowRef.current()) });
      return null;
    } finally {
      listLoading.current = false;
    }
  }, []);

  // Not before that first choice is made: until then "nothing open" must not forget the chat to resume.
  useEffect(() => {
    if (state.resumeDecided) rememberOpenChat(state.activeId);
  }, [state.resumeDecided, state.activeId]);

  /**
   * The first time the list is loaded, resume the conversation this tab had open, if it is still active: but only if the
   * driver has not chosen anything yet (no new chat, no conversation, no message written meanwhile).
   */
  const resumeOpenChat = useCallback(
    async (list: AgentConversation[] | null) => {
      const s = stateRef.current;
      if (list && !s.resumeDecided && s.activeId === null && selectActivePending(s) === null) {
        const id = openChat();
        const earlier = list.find((c) => c.id === id && c.status === "active");
        if (earlier) await openConversation(earlier.id);
      }
    },
    [openConversation],
  );

  /** Shows the panel and loads the conversation list. The first time, resumes the conversation this tab had open. */
  const open = useCallback(async () => {
    dispatch({ type: "OPENED" });
    await resumeOpenChat(await refreshList());
  }, [refreshList, resumeOpenChat]);

  const close = useCallback(() => dispatch({ type: "CLOSED" }), []);
  const toggle = useCallback(() => {
    if (stateRef.current.isOpen) dispatch({ type: "CLOSED" });
    else void open();
  }, [open]);

  const startNewConversation = useCallback(() => dispatch({ type: "NEW_CHAT_STARTED" }), []);

  const switchTo = useCallback(
    async (conversationId: string) => {
      const s = stateRef.current;
      if (s.activeId === conversationId && s.messagesStatus !== "error") return;
      await openConversation(conversationId);
    },
    [openConversation],
  );

  /** Deletes a conversation (and its messages) on the server. One that is already gone counts as deleted. */
  const deleteConversation = useCallback(async (conversationId: string) => {
    try {
      await deleteConversationRequest(conversationId);
    } catch (e) {
      const error = toAgentError(e, nowRef.current());
      if (error.kind !== "not_found") {
        dispatch({ type: "ERROR_SET", error });
        return;
      }
    }
    dispatch({ type: "DELETE_SUCCEEDED", conversationId });
  }, []);

  /** The page before the oldest message on screen. The API has no "more" flag, so this is offered while pages come back full. */
  const loadOlderMessages = useCallback(async () => {
    const s = stateRef.current;
    const first = s.messages[0];
    if (!s.activeId || !first || !s.hasMoreHistory || s.olderStatus === "loading") return;
    const conversationId = s.activeId;
    const loadId = nextId();
    dispatch({ type: "OLDER_LOAD_STARTED", loadId, conversationId });
    try {
      const { messages } = await getConversation(conversationId, { before: first.id });
      dispatch({ type: "OLDER_LOADED", loadId, conversationId, messages });
    } catch (e) {
      dispatch({ type: "OLDER_FAILED", loadId, conversationId, error: toAgentError(e, nowRef.current()) });
    }
  }, []);

  /** Tries again whatever failed to load: the conversation on screen, or else the list (and then the first-time resume it missed). */
  const reload = useCallback(async () => {
    const s = stateRef.current;
    if (s.activeId && s.messagesStatus === "error") await openConversation(s.activeId);
    else await resumeOpenChat(await refreshList());
  }, [openConversation, refreshList, resumeOpenChat]);

  /* ---------------- sending ---------------- */

  /**
   * One attempt at sending a message: create the conversation if it has none (once: a retry reuses it), then send. The draft,
   * and so the clientMessageId, is the one the message was written with.
   */
  const attempt = useCallback(async (draft: MessageDraft, requestId: number, conversationId: string | null, target: string) => {
    const ctrl = new AbortController();
    controllers.current.add(ctrl);
    const keys = [target];
    try {
      let id = conversationId;
      if (!id) {
        const conversation = await createConversation();
        dispatch({ type: "CONVERSATION_CREATED", clientMessageId: draft.clientMessageId, requestId, conversation });
        id = conversation.id;
        inFlight.current.add(id); // the new chat is now this conversation: a second submit must find it busy too
        keys.push(id);
      }
      const turn = await sendMessageRequest(id, draft, { signal: ctrl.signal });
      dispatch({ type: "SEND_SUCCEEDED", clientMessageId: draft.clientMessageId, requestId, turn });
    } catch (e) {
      const error = toAgentError(e, nowRef.current());
      dispatch({
        type: "SEND_FAILED",
        clientMessageId: draft.clientMessageId,
        requestId,
        error,
        ...(error.retryAfterSec !== undefined ? { retryNotBefore: nowRef.current() + error.retryAfterSec * 1000 } : {}),
      });
    } finally {
      controllers.current.delete(ctrl);
      for (const k of keys) inFlight.current.delete(k);
    }
  }, []);

  /** Sends what the driver wrote. Does nothing while a message is being sent, waits for a retry, or the history is loading. */
  const sendMessage = useCallback(
    async (text: string) => {
      const s = stateRef.current;
      if (!canStartSend(s)) return;
      const target = targetOf(s.activeId, s.viewId);
      if (inFlight.current.has(target)) return;
      let draft: MessageDraft;
      try {
        draft = createMessageDraft(text, contextRef.current); // the one place a message gets its id and captures its context
      } catch (e) {
        dispatch({ type: "ERROR_SET", error: toAgentError(e, nowRef.current()) });
        return;
      }
      inFlight.current.add(target);
      const requestId = nextId();
      dispatch({ type: "SEND_STARTED", requestId, draft, createdAt: new Date(nowRef.current()).toISOString() });
      await attempt(draft, requestId, s.activeId, target);
    },
    [attempt],
  );

  /** Sends a failed message again: the same draft, so the same clientMessageId and the very same payload, context included. */
  const retryMessage = useCallback(
    async (clientMessageId: string) => {
      const p = stateRef.current.pending.find((x) => x.clientMessageId === clientMessageId);
      if (!p || p.status !== "failed" || (p.error && !p.error.retryable)) return;
      if (p.retryNotBefore !== null && nowRef.current() < p.retryNotBefore) return; // the server asked to wait
      const target = targetOf(p.conversationId, p.viewId);
      if (inFlight.current.has(target)) return;
      inFlight.current.add(target);
      const requestId = nextId();
      dispatch({ type: "RETRY_STARTED", clientMessageId, requestId });
      await attempt(p.draft, requestId, p.conversationId, target);
    },
    [attempt],
  );

  /** Drops a message that failed and will not be retried. */
  const discardMessage = useCallback((clientMessageId: string) => dispatch({ type: "PENDING_DISCARDED", clientMessageId }), []);
  /** For a conversation that is closed or gone: carries the failed message over to a new chat, ready to retry there. */
  const moveMessageToNewConversation = useCallback((clientMessageId: string) => dispatch({ type: "PENDING_MOVED_TO_NEW_CHAT", clientMessageId }), []);
  const dismissError = useCallback(() => dispatch({ type: "ERROR_DISMISSED" }), []);
  /** Shows a problem in the panel's banner (for example a "Review again" the agent service refused). */
  const reportError = useCallback((error: AgentError) => dispatch({ type: "ERROR_SET", error }), []);

  /* ---------------- booking requests ---------------- */

  /** Reads the conversation's requests again (which also makes the agent service check an unknown outcome). Failures are quiet: the card keeps the last answer. */
  const [checks, setChecks] = useState(0);
  /**
   * Re-reads the open conversation: new messages (such as an owner's decision) and the booking requests' current state. It keeps
   * what is on screen, and it does nothing while a message is being sent or a request is being approved or rejected.
   */
  const refreshChat = useCallback(async () => {
    const conversationId = stateRef.current.activeId;
    if (!conversationId) return;
    try {
      const { conversation, messages, actions } = await getConversation(conversationId);
      dispatch({ type: "CHAT_REFRESHED", conversationId, conversation, messages, actions });
      noteActions(actions);
    } catch (e) {
      dispatch({ type: "ERROR_SET", error: toAgentError(e, nowRef.current()) });
    }
  }, [noteActions]);

  const refreshActions = useCallback(async () => {
    const s = stateRef.current;
    if (!s.activeId) return;
    const conversationId = s.activeId;
    const readId = nextId();
    dispatch({ type: "ACTIONS_READ_STARTED", readId });
    try {
      const { actions } = await getConversation(conversationId);
      dispatch({ type: "ACTIONS_REFRESHED", conversationId, readId, actions });
      noteActions(actions);
    } catch {
      // Tried again on the next check. The read is closed so it holds nothing.
      dispatch({ type: "ACTIONS_REFRESHED", conversationId: "", readId, actions: [] });
    } finally {
      setChecks((n) => n + 1);
    }
  }, [noteActions]);

  /**
   * "Review booking": asks the agent service to prepare a request for the driver to review. Nothing is booked. The car is
   * the map's selected car (or, to review an earlier request again, that request's own car).
   */
  const proposeBooking = useCallback(
    async (input: BookingProposalInput, carId?: string): Promise<ProposeResult> => {
      const conversationId = stateRef.current.activeId;
      if (!conversationId) return { ok: false, error: NO_CONVERSATION };
      const selectedCarId = carId ?? contextRef.current.selectedCarId;
      if (!selectedCarId) return { ok: false, error: NO_CAR };
      if (proposing.current.has(conversationId)) return { ok: false, error: { kind: "busy", message: "A booking request is already being prepared.", retryable: true, toastShown: false } };
      proposing.current.add(conversationId);
      try {
        const action = await createBookingProposal(conversationId, { ...input, selectedCarId });
        dispatch({ type: "ACTION_UPSERTED", conversationId, action });
        // The new request replaced any earlier one on the server: read their states from it, never assumed here.
        void refreshActions();
        return { ok: true, action };
      } catch (e) {
        return { ok: false, error: toAgentError(e, nowRef.current()) };
      } finally {
        proposing.current.delete(conversationId);
      }
    },
    [refreshActions],
  );

  /**
   * "Review walk-in request": asks the agent service to prepare a walk-in request for the driver to review. Nothing is requested
   * or charged. The car is the map's selected car (or, to review an earlier request again, that request's own car).
   */
  const proposeWalkIn = useCallback(
    async (stationId: string, carId?: string): Promise<WalkInProposeResult> => {
      const conversationId = stateRef.current.activeId;
      if (!conversationId) return { ok: false, error: NO_CONVERSATION_WALK_IN };
      const selectedCarId = carId ?? contextRef.current.selectedCarId;
      if (!selectedCarId) return { ok: false, error: NO_CAR };
      if (proposing.current.has(conversationId)) return { ok: false, error: { kind: "busy", message: "A request is already being prepared.", retryable: true, toastShown: false } };
      proposing.current.add(conversationId);
      try {
        const action = await createWalkInProposal(conversationId, { stationId, selectedCarId });
        dispatch({ type: "ACTION_UPSERTED", conversationId, action });
        // The new request replaced any earlier one on the server: read their states from it, never assumed here.
        void refreshActions();
        return { ok: true, action };
      } catch (e) {
        return { ok: false, error: toAgentError(e, nowRef.current()) };
      } finally {
        proposing.current.delete(conversationId);
      }
    },
    [refreshActions],
  );

  /** Prepares the same request again as a new one (after it timed out or its details changed). The driver reviews it again. */
  const reviewAgain = useCallback(
    (actionId: string): Promise<ProposeResult | WalkInProposeResult> => {
      const a = stateRef.current.actions.find((x) => x.id === actionId);
      if (!a) return Promise.resolve({ ok: false, error: NO_CONVERSATION });
      if (a.kind === "walk_in") return proposeWalkIn(a.walkIn.stationId, a.walkIn.carId);
      const b = a.booking;
      if (b.socCurrent === undefined || b.socTarget === undefined) return Promise.resolve({ ok: false, error: NO_CONVERSATION });
      return proposeBooking({ stationId: b.stationId, chargerIndex: b.chargerIndex, startsAt: b.startsAt, slotDate: b.slotDate, socCurrent: b.socCurrent, socTarget: b.socTarget }, b.carId);
    },
    [proposeBooking, proposeWalkIn],
  );

  /**
   * A request card's Approve or Reject (booking or walk-in, by the request's own kind). Only a request still waiting for the driver; one click per request (a second click,
   * even in the same tick, does nothing). Approve sends the request's own paramsHash, as the agent service gave it.
   */
  const decide = useCallback(
    async (op: "approve" | "reject", actionId: string) => {
      const s = stateRef.current;
      const conversationId = s.activeId;
      const action = s.actions.find((a) => a.id === actionId);
      // Only a request still waiting for the driver and inside the server's deadline; the agent service checks both again. The one
      // exception: a walk-in whose outcome is still unknown after the deadline is sent again only by the driver's own Approve.
      if (!conversationId || !action) return;
      const inTime = Date.parse(action.expiresAt) > nowRef.current();
      const sendAgain = op === "approve" && action.kind === "walk_in" && action.status === "outcome_unknown" && !inTime;
      if (!sendAgain && (action.status !== "proposed" || !inTime)) return;
      if (s.actionOps[actionId] || actionsInFlight.current.has(actionId)) return;
      actionsInFlight.current.add(actionId);
      if (op === "approve") watched.current.add(actionId);
      dispatch({ type: op === "approve" ? "APPROVE_STARTED" : "REJECT_STARTED", conversationId, actionId });
      try {
        const updated: ChatAction =
          action.kind === "walk_in"
            ? op === "approve"
              ? (await approveWalkInRequest(conversationId, action)).action
              : await rejectWalkInRequest(conversationId, actionId)
            : op === "approve"
              ? (await approveActionRequest(conversationId, action)).action
              : await rejectActionRequest(conversationId, actionId);
        dispatch({ type: op === "approve" ? "APPROVE_SUCCEEDED" : "REJECT_SUCCEEDED", conversationId, action: updated });
        noteActions([updated]);
      } catch (e) {
        dispatch({ type: op === "approve" ? "APPROVE_FAILED" : "REJECT_FAILED", conversationId, actionId, error: toAgentError(e, nowRef.current()) });
        // The refusal may mean the request moved on (expired, replaced, already approved elsewhere): show what the server has.
        void refreshActions();
      } finally {
        actionsInFlight.current.delete(actionId);
      }
    },
    [noteActions, refreshActions],
  );
  const approveAction = useCallback((actionId: string) => decide("approve", actionId), [decide]);
  const rejectAction = useCallback((actionId: string) => decide("reject", actionId), [decide]);

  // While a request is being sent or its outcome checked, read the conversation again, more slowly each time.
  const checking = selectActionsToCheck(state);
  const checkStep = useRef(0);
  useEffect(() => {
    if (!checking) {
      checkStep.current = 0;
      return;
    }
    const delay = ACTION_CHECK_DELAYS_MS[Math.min(checkStep.current, ACTION_CHECK_DELAYS_MS.length - 1)]!;
    const id = setTimeout(() => {
      checkStep.current++;
      void refreshActions();
    }, delay);
    return () => clearTimeout(id);
  }, [checking, checks, state.activeId, refreshActions]);

  /* ---------------- what the panel reads ---------------- */

  const messages = useMemo(() => selectVisibleMessages(state), [state]);
  const activePending = selectActivePending(state);
  const currentResults = useMemo(() => selectCurrentResults(state), [state]);

  return {
    isOpen: state.isOpen,
    open,
    close,
    toggle,

    conversations: state.conversations,
    listStatus: state.listStatus,
    listError: state.listError,
    activeId: state.activeId,
    conversation: state.conversation,

    messages,
    messagesStatus: state.messagesStatus,
    hasMoreHistory: state.hasMoreHistory,
    loadingOlder: state.olderStatus === "loading",
    /** The latest problem to show (a failed load, a refused action); failed sends are on their own message. */
    error: state.error,
    /** A message is on its way (the composer should wait). */
    sending: activePending?.status === "sending",
    /** Whether a new message can be started now. */
    canSend: canStartSend(state),
    /** The latest station list and the server's expiry for it. */
    currentResults,

    /** The conversation's booking and walk-in requests, newest first, as the agent service gave them. */
    actions: state.actions,
    /** The open request, if any. */
    liveAction: selectLiveAction(state),
    /** Approve or Reject being sent, by request id. */
    actionOps: state.actionOps,
    /** Why an Approve or Reject was refused, by request id. */
    actionErrors: state.actionErrors,
    /** Whether the map has a car selected (a booking or walk-in request needs one). */
    carSelected: !!context.selectedCarId,

    refreshChat,
    sendMessage,
    retryMessage,
    discardMessage,
    moveMessageToNewConversation,
    startNewConversation,
    openConversation: switchTo,
    deleteConversation,
    loadOlderMessages,
    reload,
    dismissError,
    reportError,
    proposeBooking,
    proposeWalkIn,
    reviewAgain,
    approveAction,
    rejectAction,
  };
}

export type UseAgent = ReturnType<typeof useAgent>;
