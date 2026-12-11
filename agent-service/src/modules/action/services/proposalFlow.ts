import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ACTION_MESSAGES, CONVERSATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import { expiryFrom } from "../../conversation/models/retention.js";
import type { ConversationRepository } from "../../conversation/repositories/conversation.repository.js";
import { ACTION_CLAIM_LEASE_MS, actionExpiry } from "../action.constants.js";
import type { IPendingAction } from "../models/pendingAction.model.js";
import type { CreateResult, PendingActionRepository } from "../repositories/pendingAction.repository.js";

export interface ProposalServiceOptions {
  /** ACTION_TTL_SECONDS: how long a proposal can be approved. */
  ttlSeconds: number;
  retentionDays: number;
}

/** The proposal runs under the conversation's turn lock, held this long at most. Covers the EV Spot reads with margin. */
const PROPOSAL_LOCK_MS = 60_000;

export const notFound = () => new AppError(CONVERSATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
const busy = () => new AppError(CONVERSATION_MESSAGES.BUSY, StatusCode.CONFLICT, ERROR_CODES.CONVERSATION_BUSY);
export const inProgress = () => new AppError(ACTION_MESSAGES.IN_PROGRESS, StatusCode.CONFLICT, ERROR_CODES.ACTION_IN_PROGRESS);

export interface ProposalFlowDeps {
  actions: PendingActionRepository;
  conversations: ConversationRepository;
  options: ProposalServiceOptions;
  logger: ILogger;
  clock: () => number;
}

/** What one kind of proposal adds to the shared flow: how it is checked with EV Spot, and how it is stored. */
export interface ProposalSpec<A extends IPendingAction, D> {
  /** For the log line only. */
  label: string;
  /** Reads EV Spot as the driver and returns what the driver will be shown. Throws an AppError when it can't be proposed. */
  check(now: Date): Promise<D>;
  /** Stores the proposal (the kind's params and hash, with the display and the times). */
  create(display: D, when: { expiresAt: Date; retainUntil: Date; requestId: string }, now: Date): Promise<CreateResult<A>>;
}

/**
 * The one way any kind of proposal is made, under the conversation's turn lock, as the verified driver:
 *  - the conversation is the driver's and still takes messages;
 *  - one proposal at a time (the turn lock), and never while an action is being approved or its outcome is unknown;
 *  - the kind's check runs first, so a proposal that can't be made leaves the conversation's current one untouched;
 *  - then the current proposal (of either kind) is superseded and the new one stored with its deadline;
 *  - a conversation deleted meanwhile cancels the new proposal before anyone could learn its id.
 * Booking and walk-in proposals differ only in `spec`.
 */
export async function runProposal<A extends IPendingAction, D>(deps: ProposalFlowDeps, driver: DriverSession, conversationId: string, requestId: string, spec: ProposalSpec<A, D>): Promise<A> {
  const { actions, conversations } = deps;
  const now = new Date(deps.clock());

  const conv = await conversations.findOwned(driver.userId, conversationId, now);
  if (!conv) throw notFound();
  if (conv.status !== "active") throw new AppError(CONVERSATION_MESSAGES.CLOSED, StatusCode.CONFLICT, ERROR_CODES.CONVERSATION_CLOSED);
  // Serialised with the conversation's turns and other proposals: one at a time.
  const locked = await conversations.acquireTurnLock(driver.userId, conversationId, requestId, new Date(now.getTime() + PROPOSAL_LOCK_MS), now);
  if (!locked) {
    if (await conversations.findOwned(driver.userId, conversationId)) throw busy();
    throw notFound();
  }
  try {
    await actions.expireDue(driver.userId, conversationId, now);
    await actions.recoverLostClaims(driver.userId, conversationId, now);
    const live = await actions.findLive(driver.userId, conversationId);
    if (live && live.status !== "proposed") throw inProgress();

    const display = await spec.check(now);

    await actions.supersedeProposed(driver.userId, conversationId, now);
    const created = await spec.create(display, { expiresAt: actionExpiry(now, deps.options.ttlSeconds), retainUntil: expiryFrom(now, deps.options.retentionDays), requestId }, now);
    // live_exists: an approval took the old proposal between the check and the supersede. It is not replaced.
    if (created.kind !== "created") throw inProgress();
    // The conversation may have been deleted meanwhile (deletion does not wait for this lock). Then this proposal must
    // not stay claimable: it is cancelled before anyone could learn its id.
    if (!(await conversations.findOwned(driver.userId, conversationId))) {
      await actions.cancelForConversation(driver.userId, conversationId);
      throw notFound();
    }
    deps.logger.info(spec.label, { requestId, actionId: String(created.action._id), leaseMs: ACTION_CLAIM_LEASE_MS });
    return created.action;
  } finally {
    await conversations.releaseTurnLock(driver.userId, conversationId, requestId).catch(() => undefined);
  }
}
