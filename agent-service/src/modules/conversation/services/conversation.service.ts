import { randomUUID } from "node:crypto";
import type { Types } from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { AUTH_MESSAGES, CONVERSATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import { withTurnDeadline } from "../../../shared/utils/turnDeadline.js";
import type { AgentContext } from "../../agent/context/agentContext.js";
import type { ActionKindName, ActionStatusName, ActionSummary } from "../../agent/orchestration/actionWording.js";
import { type Orchestrator, TurnAbort } from "../../agent/orchestration/orchestrator.js";
import { ownerDecisionNotice } from "../../agent/orchestration/bookingRejection.js";
import type { RefState } from "../../agent/orchestration/references.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { IEvSpotApi } from "../../evspot/evspot.api.js";
import { type ConversationDetailDTO, type ConversationDTO, toConversationDTO, toMessageDTO, type TurnResponseDTO } from "../dtos/conversation.dto.js";
import { toAnyActionDTO } from "../../action/dtos/anyAction.dto.js";
import type { PendingActionRepository } from "../../action/repositories/pendingAction.repository.js";
import type { ApprovalService } from "../../action/services/approval.service.js";
import type { OwnerDecisionService } from "../../action/services/ownerDecision.service.js";
import { ACTION_MESSAGES } from "../../../shared/constants/messages.js";

import type { IConversation, IConversationState } from "../models/conversation.model.js";
import type { IMessage } from "../models/message.model.js";
import { expiryFrom, MAX_CONVERSATIONS_PER_DRIVER, MAX_MESSAGES_PER_CONVERSATION } from "../models/retention.js";
import type { ConversationRepository } from "../repositories/conversation.repository.js";
import type { MessageRepository } from "../repositories/message.repository.js";
import type { ToolExecutionRepository } from "../repositories/toolExecution.repository.js";
import { Types as MongooseTypes } from "mongoose";

export interface ConversationServiceOptions {
  retentionDays: number;
  historyMessages: number;
  turnTimeoutMs: number;
}

/** The turn lock outlives the turn's own deadline by this much, so a running turn never loses it to a newcomer. */
const LOCK_MARGIN_MS = 30_000;
const PAGE = 50;
/** Booking actions returned with a conversation: the live one and the most recent finished ones. */
const ACTIONS_SHOWN = 5;

const notFound = () => new AppError(CONVERSATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
const busy = () => new AppError(CONVERSATION_MESSAGES.BUSY, 409, ERROR_CODES.CONVERSATION_BUSY);

const toRefPending = (p: NonNullable<IConversationState["pendingSlots"]>): NonNullable<RefState["pendingSlots"]> => ({
  ...(p.stationId ? { stationId: String(p.stationId) } : {}),
  name: p.name ?? "",
  date: p.date,
  text: p.text ?? "",
  continuing: p.continuing,
  ask: p.ask,
  ...(p.charger != null ? { charger: p.charger } : {}),
  ...(p.answeredCharger ? { answeredCharger: p.answeredCharger === "car" || p.answeredCharger === "all" ? p.answeredCharger : Number(p.answeredCharger) } : {}),
  ...(p.skipped ? { skipped: p.skipped } : {}),
  ...(p.selectedId ? { selectedId: String(p.selectedId) } : {}),
  at: p.at,
});
const toDbPending = (p: NonNullable<RefState["pendingSlots"]>): NonNullable<IConversationState["pendingSlots"]> => ({
  ...(p.stationId ? { stationId: new MongooseTypes.ObjectId(p.stationId) } : {}),
  name: p.name.slice(0, 80),
  date: p.date,
  text: p.text.slice(0, 300),
  continuing: p.continuing,
  ask: p.ask,
  ...(p.charger !== undefined ? { charger: p.charger } : {}),
  ...(p.answeredCharger !== undefined ? { answeredCharger: String(p.answeredCharger) } : {}),
  ...(p.skipped ? { skipped: p.skipped } : {}),
  ...(p.selectedId ? { selectedId: new MongooseTypes.ObjectId(p.selectedId) } : {}),
  at: p.at,
});
const toRefSlots = (l: NonNullable<IConversationState["lastSlots"]>): NonNullable<RefState["lastSlots"]> => {
  const window = {
    ...(l.fromMinute != null ? { from: l.fromMinute } : {}),
    ...(l.toMinute != null ? { to: l.toMinute } : {}),
    ...(l.coversMinute != null ? { covers: l.coversMinute } : {}),
  };
  return {
    stationId: String(l.stationId),
    name: l.name ?? "",
    date: l.date,
    at: l.at,
    ...(l.chargerIndex != null ? { chargerIndex: l.chargerIndex } : {}),
    ...(l.listedChargers?.length ? { listedChargers: [...l.listedChargers] } : {}),
    ...(Object.keys(window).length ? { window } : {}),
  };
};
const toDbSlots = (l: NonNullable<RefState["lastSlots"]>): NonNullable<IConversationState["lastSlots"]> => ({
  stationId: new MongooseTypes.ObjectId(l.stationId),
  name: l.name.slice(0, 80),
  date: l.date,
  at: l.at,
  ...(l.chargerIndex !== undefined ? { chargerIndex: l.chargerIndex } : {}),
  ...(l.listedChargers?.length ? { listedChargers: l.listedChargers } : {}),
  ...(l.window?.from !== undefined ? { fromMinute: l.window.from } : {}),
  ...(l.window?.to !== undefined ? { toMinute: l.window.to } : {}),
  ...(l.window?.covers !== undefined ? { coversMinute: l.window.covers } : {}),
});
const toRefState = (s: IConversationState | undefined): RefState => ({
  lastResults: (s?.lastResults ?? []).map((r) => ({ position: r.position, stationId: String(r.stationId), name: r.name })),
  ...(s?.lastResultsAt ? { lastResultsAt: s.lastResultsAt } : {}),
  ...(s?.selectedStation ? { selectedStation: { stationId: String(s.selectedStation.stationId), name: s.selectedStation.name } } : {}),
  ...(s?.lastSlots ? { lastSlots: toRefSlots(s.lastSlots) } : {}),
  ...(s?.pendingSlots ? { pendingSlots: toRefPending(s.pendingSlots) } : {}),
});
const toDbState = (s: RefState, previous: IConversationState | undefined): IConversationState => ({
  lastResults: s.lastResults.map((r) => ({ position: r.position, stationId: new MongooseTypes.ObjectId(r.stationId), name: r.name.slice(0, 80) })),
  ...(s.lastResultsAt ? { lastResultsAt: s.lastResultsAt } : {}),
  ...(s.selectedStation
    ? {
        selectedStation: {
          stationId: new MongooseTypes.ObjectId(s.selectedStation.stationId),
          name: s.selectedStation.name.slice(0, 80),
          selectedAt: previous?.selectedStation && String(previous.selectedStation.stationId) === s.selectedStation.stationId ? previous.selectedStation.selectedAt : new Date(),
        },
      }
    : {}),
  ...(s.lastSlots ? { lastSlots: toDbSlots(s.lastSlots) } : {}),
  ...(s.pendingSlots ? { pendingSlots: toDbPending(s.pendingSlots) } : {}),
});
const titleFrom = (text: string) => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);

/**
 * The driver's conversations with the assistant. Every call is for the verified driver (req.driver) and goes through the
 * driver-scoped repositories: another driver's conversation is "not found". A turn runs under the conversation's lock,
 * and a repeated send (same clientMessageId) returns the stored answer instead of running again.
 */
export class ConversationService {
  constructor(
    private _conversations: ConversationRepository,
    private _messages: MessageRepository,
    private _tools: ToolExecutionRepository,
    private _actions: PendingActionRepository,
    private _orchestrator: Orchestrator,
    private _evspot: IEvSpotApi,
    private _options: ConversationServiceOptions,
    private _logger: ILogger,
    private _clock: () => number = Date.now,
    /** Checks an unknown booking outcome with EV Spot when the conversation is read. Optional for apps built without actions. */
    private _reconciler?: Pick<ApprovalService, "reconcileConversation">,
    /** Finds out whether the station rejected or cancelled a booking the agent sent. Optional for apps built without actions. */
    private _owner?: Pick<OwnerDecisionService, "recordNewDecision">,
  ) {}

  async create(driver: DriverSession): Promise<ConversationDTO> {
    const now = new Date(this._clock());
    if ((await this._conversations.countActive(driver.userId, now)) >= MAX_CONVERSATIONS_PER_DRIVER) throw new AppError(CONVERSATION_MESSAGES.TOO_MANY, 409, ERROR_CODES.TOO_MANY_CONVERSATIONS);
    return toConversationDTO(await this._conversations.create(driver.userId, now, expiryFrom(now, this._options.retentionDays)));
  }

  async list(driver: DriverSession, limit: number): Promise<ConversationDTO[]> {
    return (await this._conversations.listOwned(driver.userId, limit, new Date(this._clock()))).map(toConversationDTO);
  }

  /**
   * The conversation, a page of messages, and its booking and walk-in actions. Reading also brings the actions up to date, using only
   * proposals past their deadline become expired, an approval whose claim lease ran out becomes outcome_unknown, and an
   * unknown outcome is reconciled with EV Spot (see ApprovalService.reconcile).
   */
  async get(driver: DriverSession, id: string, before?: string): Promise<ConversationDetailDTO> {
    const now = new Date(this._clock());
    const c = await this._conversations.findOwned(driver.userId, id, now);
    if (!c) throw notFound();
    // The station's decision, if it is new, goes into the chat before the messages are read.
    const ownerText = await this.newOwnerDecisionText(driver, id, randomUUID());
    if (ownerText) {
      await this._messages.insertAssistant(driver.userId, id, {
        text: ownerText,
        cards: [],
        meta: { preRouted: "owner_decision" },
        requestId: randomUUID(),
        expiresAt: expiryFrom(now, this._options.retentionDays),
      });
    }
    const messages = await this._messages.listPage(driver.userId, id, PAGE, before, now);
    await this._actions.expireDue(driver.userId, id, now);
    await this._actions.recoverLostClaims(driver.userId, id, now);
    // An unknown outcome is checked with EV Spot as the driver (never sent again as a new booking). Failures leave it unknown.
    await this._reconciler?.reconcileConversation(driver, id);
    const actions = await this._actions.listForConversation(driver.userId, id, ACTIONS_SHOWN);
    return { conversation: toConversationDTO(c), messages: messages.map(toMessageDTO), actions: actions.map(toAnyActionDTO) };
  }

  /**
   * Deletes the conversation, its messages, tool records and booking actions now (not at retention). A proposal is
   * cancelled first. While a booking request is being approved, or its outcome is unknown, the conversation is not
   * deleted (409 ACTION_IN_PROGRESS): the booking may exist, and its record must stay until the outcome is known.
   */
  async delete(driver: DriverSession, id: string): Promise<void> {
    const now = new Date(this._clock());
    if (!(await this._conversations.findOwned(driver.userId, id, now))) throw notFound();
    // An approval whose claim was lost counts as unknown, never as gone.
    await this._actions.recoverLostClaims(driver.userId, id, now);
    const { blocked } = await this._actions.cancelForConversation(driver.userId, id, now);
    if (blocked) throw new AppError(ACTION_MESSAGES.DELETE_BLOCKED, StatusCode.CONFLICT, ERROR_CODES.ACTION_IN_PROGRESS);
    if (!(await this._conversations.deleteOwned(driver.userId, id))) throw notFound();
    await Promise.all([this._messages.deleteForConversation(driver.userId, id), this._tools.deleteForConversation(driver.userId, id), this._actions.deleteForConversation(driver.userId, id)]);
  }

  /** Records the station selected on the map, after EV Spot confirms the driver can use it. Its name comes from EV Spot. */
  async selectStation(driver: DriverSession, id: string, stationId: string, requestId?: string): Promise<ConversationDTO> {
    const now = new Date(this._clock());
    if (!(await this._conversations.findOwned(driver.userId, id, now))) throw notFound();
    const station = await this.usableStation(driver, stationId, requestId);
    if (!station) throw new AppError(CONVERSATION_MESSAGES.STATION_UNAVAILABLE, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const updated = await this._conversations.setSelectedStation(driver.userId, id, station, now);
    if (!updated) throw busy();
    return toConversationDTO(updated);
  }

  async turn(
    driver: DriverSession,
    id: string,
    body: { text: string; inputMode: "text" | "voice"; clientMessageId: string; context: AgentContext },
    requestId: string = randomUUID(),
  ): Promise<TurnResponseDTO> {
    const now = new Date(this._clock());
    const conv = await this._conversations.findOwned(driver.userId, id, now);
    if (!conv) throw notFound();

    const replay = await this.replayIfAnswered(driver, id, body.clientMessageId, conv);
    if (replay) return replay;
    if (conv.status !== "active") throw new AppError(CONVERSATION_MESSAGES.CLOSED, 409, ERROR_CODES.CONVERSATION_CLOSED);

    const lockUntil = new Date(now.getTime() + this._options.turnTimeoutMs + LOCK_MARGIN_MS);
    const locked = await this._conversations.acquireTurnLock(driver.userId, id, requestId, lockUntil, now);
    if (!locked) {
      // Another turn holds the lock, or the conversation closed or expired in the meantime.
      if (await this._conversations.findOwned(driver.userId, id)) throw busy();
      throw notFound();
    }

    let userMessage: IMessage | null = null;
    try {
      // Re-check under the lock: a copy of this send may have been answered between the check above and the lock.
      const late = await this.replayIfAnswered(driver, id, body.clientMessageId, locked);
      if (late) return late;

      const expiresAt = expiryFrom(now, this._options.retentionDays);
      const upserted = await this._messages.upsertUserMessage(driver.userId, id, { clientMessageId: body.clientMessageId, text: body.text, inputMode: body.inputMode, requestId, expiresAt });
      userMessage = upserted.message;
      if (!upserted.created) await this._messages.setUserStatus(driver.userId, id, userMessage._id as Types.ObjectId, "processing");

      const state = toRefState(locked.state);
      if (body.context.selectedStationId === null) {
        // The map has nothing selected: forget the earlier selection now (not only when the turn finishes, so that a turn
        // that fails still leaves it cleared), and for this turn's references.
        if (state.selectedStation) {
          delete state.selectedStation;
          await this._conversations.clearSelectedStation(driver.userId, id, requestId);
        }
      } else if (body.context.selectedStationId && body.context.selectedStationId !== state.selectedStation?.stationId) {
        const chosen = body.context.selectedStationId;
        const station = await withTurnDeadline(this._options.turnTimeoutMs, () => this.usableStation(driver, chosen, requestId));
        if (station) state.selectedStation = station;
      }
      const history = (await this._messages.recentExchanges(driver.userId, id, this._options.historyMessages, now)).map((m) => ({ role: m.role, text: m.text }));
      const { pendingAction, latestAction } = await this.actionContextFor(driver, id, now);

      // A decision the station made since the driver last looked comes first in this reply (recorded once, see OwnerDecisionService).
      const ownerText = await this.newOwnerDecisionText(driver, id, requestId);
      const declinedStationIds = await this.declinedStationIds(driver, id);
      const result = await this._orchestrator.run({
        driver,
        requestId,
        userText: body.text,
        context: {
          ...(body.context.selectedCarId ? { selectedCarId: body.context.selectedCarId } : {}),
          ...(body.context.location ? { location: { lat: body.context.location.lat, lng: body.context.location.lng } } : {}),
        },
        state,
        history,
        deadline: now.getTime() + this._options.turnTimeoutMs,
        ...(pendingAction ? { pendingAction } : {}),
        ...(latestAction ? { latestAction } : {}),
        ...(declinedStationIds.length ? { declinedStationIds } : {}),
      });

      const meta = { ...result.meta, outcome: result.outcome };
      const assistant = await this._messages.insertAssistant(driver.userId, id, {
        replyToMessageId: userMessage._id as Types.ObjectId,
        text: ownerText ? `${ownerText}\n\n${result.text}` : result.text,
        cards: result.cards,
        meta,
        requestId,
        expiresAt,
      });
      await this._tools.insertMany(driver.userId, id, userMessage._id as Types.ObjectId, result.toolRecords, expiresAt);
      await this._messages.setUserStatus(driver.userId, id, userMessage._id as Types.ObjectId, "answered");
      userMessage.status = "answered";

      const done = await this._conversations.completeTurn(driver.userId, id, requestId, {
        state: toDbState(result.state, locked.state),
        addedMessages: upserted.created ? 2 : 1,
        lastMessageAt: new Date(this._clock()),
        expiresAt,
        ...(locked.messageCount === 0 ? { title: titleFrom(body.text) } : {}),
        closeAtMessages: MAX_MESSAGES_PER_CONVERSATION,
      });
      if (!done) this._logger.warn("Turn finished after its lock expired; conversation state not updated", { requestId });
      // Retention covers everything in the conversation: moved forward together on every turn.
      await Promise.all([
        this._messages.extendRetention(driver.userId, id, expiresAt),
        this._tools.extendRetention(driver.userId, id, expiresAt),
        this._actions.extendRetention(driver.userId, id, expiresAt),
      ]);

      this._logger.info("Agent turn", {
        requestId,
        outcome: result.outcome,
        llmCalls: result.meta.llmCalls,
        tools: result.meta.toolCalls.map((t) => `${t.tool}:${t.ok ? "ok" : t.errorCode}`),
        latencyMs: result.meta.latencyMs,
        stopReason: result.meta.stopReason,
      });
      return {
        conversation: toConversationDTO(done ?? locked),
        userMessage: toMessageDTO(userMessage),
        assistantMessage: toMessageDTO(assistant),
        outcome: result.outcome,
        replayed: false,
        meta: {
          llmCalls: result.meta.llmCalls,
          toolCalls: result.meta.toolCalls.map((t) => ({ tool: t.tool, ok: t.ok })),
          retryUsed: result.meta.retryUsed,
          ...(result.meta.stopReason ? { stopReason: result.meta.stopReason } : {}),
          latencyMs: result.meta.latencyMs,
        },
      };
    } catch (e) {
      if (userMessage) await this._messages.setUserStatus(driver.userId, id, userMessage._id as Types.ObjectId, "failed").catch(() => undefined);
      if (e instanceof TurnAbort) {
        if (e.kind === "session_expired") throw new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
        this._logger.warn("Model unavailable for a turn", { requestId, reason: e.message });
        throw new AppError(CONVERSATION_MESSAGES.LLM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.LLM_UNAVAILABLE);
      }
      throw e;
    } finally {
      await this._conversations.releaseTurnLock(driver.userId, id, requestId).catch(() => undefined);
    }
  }

  /** The stored answer to a send that was already answered, or null. */
  private async replayIfAnswered(driver: DriverSession, id: string, clientMessageId: string, conv: IConversation): Promise<TurnResponseDTO | null> {
    const existing = await this._messages.findByClientMessageId(driver.userId, id, clientMessageId);
    if (!existing) return null;
    const reply = await this._messages.findReplyTo(driver.userId, id, existing._id as Types.ObjectId);
    if (!reply) return null;
    const meta = (reply.meta ?? {}) as { outcome?: TurnResponseDTO["outcome"] };
    return {
      conversation: toConversationDTO(conv),
      userMessage: toMessageDTO(existing),
      assistantMessage: toMessageDTO(reply),
      outcome: meta.outcome ?? "answered",
      replayed: true,
      meta: { llmCalls: 0, toolCalls: [], retryUsed: false, latencyMs: 0 },
    };
  }

  /**
   * The driver's latest action of either kind in this conversation (kind and status only), for the turn, and whether it is
   * one that is waiting on the driver or being sent or checked (the one a typed "yes"/"no" is answered for). A read only: a
   * turn never moves an action (expiry, claims and reconciliation stay with reads of the conversation and the approval
   * routes), so the state is read as those would leave it: a proposal past its deadline is expired (it can no longer be
   * approved), and an approval whose claim lease ran out is an unknown outcome.
   */
  private async actionContextFor(
    driver: DriverSession,
    id: string,
    now: Date,
  ): Promise<{ pendingAction?: { kind: ActionKindName; status: "proposed" | "approving" | "outcome_unknown" }; latestAction?: ActionSummary }> {
    const [latest] = await this._actions.listForConversation(driver.userId, id, 1);
    if (!latest) return {};
    let status: ActionStatusName = latest.status;
    if (status === "proposed" && latest.expiresAt <= now) status = "expired";
    else if (status === "approving" && latest.claim && latest.claim.leaseUntil <= now) status = "outcome_unknown";
    const latestAction: ActionSummary = {
      kind: latest.kind,
      status,
      ...(latest.kind === "walk_in" && latest.result?.walkInStatus ? { walkInStatus: latest.result.walkInStatus } : {}),
    };
    if (status === "proposed" || status === "approving" || status === "outcome_unknown") return { pendingAction: { kind: latest.kind, status }, latestAction };
    return { latestAction };
  }

  /** The stations whose owner declined a booking the driver made in this conversation (from the stored actions, no EV Spot call). */
  private async declinedStationIds(driver: DriverSession, id: string): Promise<string[]> {
    const actions = await this._actions.listForConversation(driver.userId, id, 20);
    const ids = actions.flatMap((a) => (a.kind === "booking" && a.result?.ownerDecision ? [a.params.stationId] : []));
    return [...new Set(ids)];
  }

  /** The chat text for the station's decision on the driver's latest agent booking, when it is new; null otherwise. */
  private async newOwnerDecisionText(driver: DriverSession, id: string, requestId: string): Promise<string | null> {
    if (!this._owner) return null;
    const booking = await this._owner.recordNewDecision(driver, id, requestId);
    return booking ? ownerDecisionNotice(booking) : null;
  }

  /** The station's display name if the driver can use it right now, according to EV Spot; null otherwise. */
  private async usableStation(driver: DriverSession, stationId: string, requestId?: string): Promise<{ stationId: string; name: string } | null> {
    const a = await this._evspot.chargerAvailability(driver.credentials, [stationId], undefined, requestId);
    const s = a.stations.find((x) => x.stationId === stationId);
    return s ? { stationId, name: s.name } : null;
  }
}
