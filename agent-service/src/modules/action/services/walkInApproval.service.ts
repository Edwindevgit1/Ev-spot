import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ACTION_MESSAGES, AUTH_MESSAGES, CONVERSATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { ConversationRepository } from "../../conversation/repositories/conversation.repository.js";
import type { EvSpotWalkIn, IEvSpotWalkInApi } from "../../evspot/evspot.api.js";
import { ACTION_CLAIM_LEASE_MS } from "../action.constants.js";
import { toWalkInActionDTO, type WalkInActionDTO } from "../dtos/walkInAction.dto.js";
import { asWalkIn, type IWalkInAction } from "../models/pendingAction.model.js";
import type { PendingActionRepository } from "../repositories/pendingAction.repository.js";
import type { WalkInDisplay } from "../rules/walkInDisplay.js";
import { walkInRequestKey } from "../rules/walkInRequestKey.js";
import { classifyWalkInError, WALK_IN_FAILURE_TEXT } from "./walkInErrors.js";
import { inspectWalkIn, type WalkInProposalReads } from "./walkInCheck.js";

/** The only holder of createWalkIn. Nothing the language model can reach is given this. */
export type WalkInApprovalApi = WalkInProposalReads & Pick<IEvSpotWalkInApi, "createWalkIn">;

export interface WalkInApprovalResult {
  action: WalkInActionDTO;
  /** The action had already succeeded: this is its stored result, and nothing was sent again. */
  replayed?: true;
  /** Another request is approving it right now: this is its current state. */
  inProgress?: true;
}

// The same answers the booking approval gives for the same situations (kept here so the two services stay independent).
const notFound = (message: string = ACTION_MESSAGES.NOT_FOUND) => new AppError(message, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
const notPending = (message: string = ACTION_MESSAGES.NOT_PENDING) => new AppError(message, StatusCode.CONFLICT, ERROR_CODES.ACTION_NOT_PENDING);
const sessionExpired = () => new AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);

/** The EV Spot walk-in as the action stores it: its id and the status EV Spot reported, never anything inferred here. */
const resultOf = (w: EvSpotWalkIn) => ({
  walkInId: w.id,
  walkInStatus: w.status,
  ...(Number.isNaN(Date.parse(w.requestedAt)) ? {} : { requestedAt: new Date(w.requestedAt) }),
});

/**
 * Approval and rejection of walk-in proposals. The driver's explicit approval (an HTTP call from the web app carrying the
 * proposal's params hash) is the only way a walk-in request is ever opened by this service:
 *   claim (atomic: this driver and conversation, a walk-in action, still proposed, before its deadline, the exact params hash)
 *   -> revalidate with EV Spot, with current data (car, station, connector, no walk-in in progress)
 *   -> POST /walk-ins once, with the action's durable key
 *   -> record the outcome, fenced by the claim.
 * It sends only what the stored action holds (its station and car) and the key. A request EV Spot accepts is only `requested`:
 * the station owner decides whether to accept it and which charger to reserve, later and separately. Repeated or concurrent
 * approvals never send twice: one claim wins, the others see the stored state. An outcome that is not known is reconciled
 * with the same key, never a new one, and never through the booking code.
 */
export class WalkInApprovalService {
  constructor(
    private _actions: PendingActionRepository,
    private _conversations: ConversationRepository,
    private _evspot: WalkInApprovalApi,
    private _logger: ILogger,
    private _clock: () => number = Date.now,
  ) {}

  async approve(driver: DriverSession, conversationId: string, actionId: string, paramsHash: string, requestId: string): Promise<WalkInApprovalResult> {
    const now = new Date(this._clock());
    if (!(await this._conversations.findOwned(driver.userId, conversationId, now))) throw notFound(CONVERSATION_MESSAGES.NOT_FOUND);
    await this._actions.expireDue(driver.userId, conversationId, now);
    await this._actions.recoverLostClaims(driver.userId, conversationId, now);

    // Walk-in actions only: a booking action is not this service's to claim (it is not found here), whatever its id and hash.
    const claim = await this._actions.claim(driver.userId, conversationId, actionId, paramsHash, requestId, now, ACTION_CLAIM_LEASE_MS, "walk_in");
    if (claim.kind === "claimed") return { action: toWalkInActionDTO(await this.execute(driver, claim.action, requestId)) };

    const a = claim.action;
    if (!a) throw notFound();
    switch (a.status) {
      case "succeeded":
        return { action: toWalkInActionDTO(a), replayed: true };
      case "approving":
        return { action: toWalkInActionDTO(a), inProgress: true };
      case "outcome_unknown":
        // The driver tapped again, for the request they were shown: only this may send it after its deadline.
        if (a.paramsHash !== paramsHash) throw new AppError(ACTION_MESSAGES.CHANGED, StatusCode.CONFLICT, ERROR_CODES.ACTION_CHANGED);
        return { action: toWalkInActionDTO(await this.reconcile(driver, a, requestId, { driverAsked: true })) };
      case "stale":
      case "failed_before_create":
        return { action: toWalkInActionDTO(a) };
      case "proposed":
        if (a.paramsHash !== paramsHash) throw new AppError(ACTION_MESSAGES.CHANGED, StatusCode.CONFLICT, ERROR_CODES.ACTION_CHANGED);
        throw notPending(); // its deadline passed between the expiry sweep and the claim
      default:
        throw notPending();
    }
  }

  /** proposed -> rejected. Repeating it returns the rejected action. Nothing is sent to EV Spot. Only a walk-in action, only this driver's. */
  async reject(driver: DriverSession, conversationId: string, actionId: string): Promise<WalkInActionDTO> {
    const now = new Date(this._clock());
    if (!(await this._conversations.findOwned(driver.userId, conversationId, now))) throw notFound(CONVERSATION_MESSAGES.NOT_FOUND);
    await this._actions.expireDue(driver.userId, conversationId, now);
    const rejected = await this._actions.reject(driver.userId, conversationId, actionId, now, "walk_in");
    if (rejected) return toWalkInActionDTO(rejected);
    const a = await this._actions.findOwned(driver.userId, actionId);
    // Another kind's action is not found here, as another driver's or another conversation's is.
    if (!a || a.kind !== "walk_in" || String(a.conversationId) !== conversationId.toLowerCase()) throw notFound();
    throw notPending(ACTION_MESSAGES.NOT_REJECTABLE);
  }

  /** Reconciles the conversation's unknown walk-in outcome, if any (on every read of the conversation). Never throws: a failure leaves it unknown. */
  async reconcileConversation(driver: DriverSession, conversationId: string, requestId?: string): Promise<void> {
    const live = await this._actions.findLive(driver.userId, conversationId);
    // A booking's unknown outcome is not this service's: it is reconciled by the booking approval, with booking calls.
    if (live?.status !== "outcome_unknown" || live.kind !== "walk_in") return;
    await this.reconcile(driver, live, requestId).catch((e) =>
      this._logger.warn("Walk-in reconciliation failed; will retry on the next read", { requestId, actionId: String(live._id), err: (e as Error).message }),
    );
  }

  /**
   * Resolves an unknown outcome, as the driver, for this exact action only. It never matches on station, car, time or status,
   * never makes a new key, and never records a failure: with no way to ask EV Spot to close a key, nothing short of EV Spot
   * answering with the walk-in can settle it.
   *  1. A walk-in EV Spot lists under this action's own key: succeeded (with EV Spot's id and status). A list without it, or an
   *     empty one, proves nothing and is ignored.
   *  2. Otherwise the same keyed request again: EV Spot returns the walk-in if it was made (never a second one), or makes it
   *     once. Made: succeeded. Anything else, a refusal included, stays unknown: a refusal does not prove an earlier attempt,
   *     still on its way, will not be carried out.
   * Step 2 runs by itself (on a read) only before the proposal's deadline. After it, the request may no longer be what the
   * driver wants, so it is sent only when they tap again (`driverAsked`); a read then just looks. Only a claimed action can
   * be outcome_unknown: a proposal that was never approved expires, cannot be claimed and is never reconciled.
   */
  async reconcile(driver: DriverSession, a: IWalkInAction, requestId?: string, opts: { driverAsked?: boolean } = {}): Promise<IWalkInAction> {
    if (a.status !== "outcome_unknown") return a;
    const key = walkInRequestKey(a);
    const found = (await this._evspot.listWalkIns(driver.credentials, requestId)).find((w) => w.clientRequestId === key);
    if (found) return await this.succeeded(driver, a, found);
    if (!opts.driverAsked && new Date(this._clock()) >= a.expiresAt) return a;

    try {
      const created = await this._evspot.createWalkIn(driver.credentials, { stationId: a.params.stationId, carId: a.params.carId, clientRequestId: key }, requestId);
      return await this.succeeded(driver, a, created.walkIn);
    } catch (e) {
      const f = classifyWalkInError(e);
      if (!f) throw e;
      if (f.kind === "session_expired") throw sessionExpired();
      this._logger.warn("Walk-in outcome still unknown after the same-key retry", { requestId, actionId: String(a._id), code: f.code });
    }
    return a;
  }

  private async succeeded(driver: DriverSession, a: IWalkInAction, w: EvSpotWalkIn): Promise<IWalkInAction> {
    const id = String(a._id);
    const done = await this._actions.resolveUnknown(driver.userId, id, "succeeded", { result: resultOf(w) }, new Date(this._clock()));
    this._logger.info("Walk-in outcome reconciled", { actionId: id, status: done?.status ?? "already_resolved" });
    return asWalkIn(done ?? (await this._actions.findOwned(driver.userId, id)) ?? a);
  }

  /** Runs a claimed approval to its outcome. Every write is fenced by the claim (requestId). */
  private async execute(driver: DriverSession, a: IWalkInAction, requestId: string): Promise<IWalkInAction> {
    const id = String(a._id);
    const finish = async (to: "succeeded" | "stale" | "failed_before_create" | "outcome_unknown", outcome: Parameters<PendingActionRepository["finish"]>[4]) =>
      asWalkIn((await this._actions.finish(driver.userId, id, requestId, to, outcome, new Date(this._clock()))) ?? (await this._actions.findOwned(driver.userId, id)) ?? a);
    const beforeCreate = (code: string, message?: string) => ({ failure: { stage: "before_create" as const, code, message: message ?? WALK_IN_FAILURE_TEXT[code] ?? code } });

    // 1. Revalidate with current EV Spot data (never the proposal's snapshot). Nothing has been sent yet, so every failure here
    //    is definitely before creation. An owner who is busy or offline, no recorded free charger, and an occupied charger are
    //    warnings the driver already saw: the owner decides, so none of them stops the request.
    let fresh: WalkInDisplay;
    try {
      const r = await inspectWalkIn(this._evspot, driver, a.params, requestId, new Date(this._clock()));
      if (!r.ok) {
        switch (r.reason) {
          case "car":
            return await finish("stale", beforeCreate("CAR_UNAVAILABLE"));
          case "station":
            return await finish("stale", beforeCreate("STATION_UNAVAILABLE"));
          case "connector":
            return await finish("stale", beforeCreate("CONNECTOR_MISMATCH"));
          case "active":
            return await finish("failed_before_create", beforeCreate("ALREADY_ACTIVE"));
        }
      }
      fresh = r.display;
    } catch (e) {
      const f = classifyWalkInError(e);
      if (f?.kind === "session_expired") {
        await this._actions.releaseClaim(driver.userId, id, requestId);
        throw sessionExpired();
      }
      if (f?.kind === "refused") return await finish("failed_before_create", beforeCreate(f.code, f.message));
      if (f?.kind === "unknown") return await finish("failed_before_create", beforeCreate("UPSTREAM_UNAVAILABLE"));
      // Unexpected (a bug or the database): nothing was sent, so the claim is given back and the error surfaces.
      await this._actions.releaseClaim(driver.userId, id, requestId).catch(() => null);
      throw e;
    }
    // The driver approved the price they were shown: a different one is a different request, to be reviewed again.
    if (fresh.tariffPaisePerKwh !== a.display?.tariffPaisePerKwh) return await finish("stale", beforeCreate("DETAILS_CHANGED"));

    // 2. The one write: the stored station and car, and the action's durable key. Nothing else goes out.
    try {
      const created = await this._evspot.createWalkIn(driver.credentials, { stationId: a.params.stationId, carId: a.params.carId, clientRequestId: walkInRequestKey(a) }, requestId);
      this._logger.info("Walk-in approved and requested", { requestId, actionId: id, walkInId: created.walkIn.id, status: created.walkIn.status, replayed: created.replayed });
      return await finish("succeeded", { result: resultOf(created.walkIn) });
    } catch (e) {
      const f = classifyWalkInError(e);
      if (f?.kind === "session_expired") {
        await this._actions.releaseClaim(driver.userId, id, requestId);
        throw sessionExpired();
      }
      if (f?.kind === "refused") return await finish("failed_before_create", beforeCreate(f.code, f.message));
      if (f?.kind === "unknown") {
        this._logger.warn("Walk-in outcome unknown; will reconcile", { requestId, actionId: id, code: f.code });
        return await finish("outcome_unknown", { failure: { stage: "after_unknown", code: f.code } });
      }
      // Unexpected after the request may have gone out: never give the claim back. The lease turns it into outcome_unknown and
      // it is reconciled.
      throw e;
    }
  }
}
