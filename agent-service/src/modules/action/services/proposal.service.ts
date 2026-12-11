import { randomUUID } from "node:crypto";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ACTION_MESSAGES, CONVERSATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import { expiryFrom } from "../../conversation/models/retention.js";
import type { ConversationRepository } from "../../conversation/repositories/conversation.repository.js";
import { ACTION_CLAIM_LEASE_MS, actionExpiry } from "../action.constants.js";
import { type ActionDTO, toActionDTO } from "../dtos/action.dto.js";
import type { PendingActionRepository } from "../repositories/pendingAction.repository.js";
import { parseBookingParams } from "../rules/bookingParams.js";
import { checkBooking, type ProposalReads } from "./bookingCheck.js";
import type { CreateProposalBody } from "../validations/action.validations.js";

export type { ProposalReads } from "./bookingCheck.js";

export interface ProposalServiceOptions {
  /** ACTION_TTL_SECONDS: how long a proposal can be approved. */
  ttlSeconds: number;
  retentionDays: number;
}

/** The proposal runs under the conversation's turn lock, held this long at most. Covers five EV Spot reads with margin. */
const PROPOSAL_LOCK_MS = 60_000;

const notFound = () => new AppError(CONVERSATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
const busy = () => new AppError(CONVERSATION_MESSAGES.BUSY, StatusCode.CONFLICT, ERROR_CODES.CONVERSATION_BUSY);
const inProgress = () => new AppError(ACTION_MESSAGES.IN_PROGRESS, StatusCode.CONFLICT, ERROR_CODES.ACTION_IN_PROGRESS);

/**
 * Makes a booking proposal: what the driver will be asked to approve. Bound to the verified driver, the conversation and
 * the exact params (by their hash). Every fact shown is read from EV Spot as the driver, now: the car is theirs and has a
 * battery size, the slot is in EV Spot's live list for that charger and date, and the quote and wallet balance are
 * current. Nothing is booked and no money moves. A new proposal supersedes the conversation's current one; one being
 * approved, or whose outcome is still unknown, is never replaced.
 */
export class ProposalService {
  constructor(
    private _actions: PendingActionRepository,
    private _conversations: ConversationRepository,
    private _evspot: ProposalReads,
    private _options: ProposalServiceOptions,
    private _logger: ILogger,
    private _clock: () => number = Date.now,
  ) {}

  async propose(driver: DriverSession, conversationId: string, body: CreateProposalBody, requestId: string = randomUUID()): Promise<ActionDTO> {
    const { selectedCarId, ...rest } = body;
    const { params, paramsHash } = parseBookingParams({ ...rest, carId: selectedCarId });
    const now = new Date(this._clock());

    const conv = await this._conversations.findOwned(driver.userId, conversationId, now);
    if (!conv) throw notFound();
    if (conv.status !== "active") throw new AppError(CONVERSATION_MESSAGES.CLOSED, StatusCode.CONFLICT, ERROR_CODES.CONVERSATION_CLOSED);
    // Serialised with the conversation's turns and other proposals: one at a time.
    const locked = await this._conversations.acquireTurnLock(driver.userId, conversationId, requestId, new Date(now.getTime() + PROPOSAL_LOCK_MS), now);
    if (!locked) {
      if (await this._conversations.findOwned(driver.userId, conversationId)) throw busy();
      throw notFound();
    }
    try {
      await this._actions.expireDue(driver.userId, conversationId, now);
      await this._actions.recoverLostClaims(driver.userId, conversationId, now);
      const live = await this._actions.findLive(driver.userId, conversationId);
      if (live && live.status !== "proposed") throw inProgress();

      const display = await checkBooking(this._evspot, driver, params, requestId, now);

      await this._actions.supersedeProposed(driver.userId, conversationId, now);
      const created = await this._actions.create(
        driver.userId,
        conversationId,
        { params, paramsHash, display, expiresAt: actionExpiry(now, this._options.ttlSeconds), retainUntil: expiryFrom(now, this._options.retentionDays), requestId },
        now,
      );
      // live_exists: an approval took the old proposal between the check and the supersede. It is not replaced.
      if (created.kind !== "created") throw inProgress();
      // The conversation may have been deleted meanwhile (deletion does not wait for this lock). Then this proposal must
      // not stay claimable: it is cancelled before anyone could learn its id.
      if (!(await this._conversations.findOwned(driver.userId, conversationId))) {
        await this._actions.cancelForConversation(driver.userId, conversationId);
        throw notFound();
      }
      this._logger.info("Booking proposal", { requestId, actionId: String(created.action._id), leaseMs: ACTION_CLAIM_LEASE_MS });
      return toActionDTO(created.action);
    } finally {
      await this._conversations.releaseTurnLock(driver.userId, conversationId, requestId).catch(() => undefined);
    }
  }
}
