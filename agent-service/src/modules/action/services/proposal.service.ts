import { randomUUID } from "node:crypto";
import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { ConversationRepository } from "../../conversation/repositories/conversation.repository.js";
import { type ActionDTO, toActionDTO } from "../dtos/action.dto.js";
import type { PendingActionRepository } from "../repositories/pendingAction.repository.js";
import { parseBookingParams } from "../rules/bookingParams.js";
import { checkBooking, type ProposalReads } from "./bookingCheck.js";
import { type ProposalServiceOptions, runProposal } from "./proposalFlow.js";
import type { CreateProposalBody } from "../validations/action.validations.js";

export type { ProposalReads } from "./bookingCheck.js";
export type { ProposalServiceOptions } from "./proposalFlow.js";

/**
 * Makes a booking proposal: what the driver will be asked to approve. Bound to the verified driver, the conversation and
 * the exact params (by their hash). Every fact shown is read from EV Spot as the driver, now: the car is theirs and has a
 * battery size, the slot is in EV Spot's live list for that charger and date, and the quote and wallet balance are
 * current. Nothing is booked and no money moves. A new proposal supersedes the conversation's current one; one being
 * approved, or whose outcome is still unknown, is never replaced. The sequence itself is shared with walk-in proposals
 * (proposalFlow.ts).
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
    const deps = { actions: this._actions, conversations: this._conversations, options: this._options, logger: this._logger, clock: this._clock };
    const action = await runProposal(deps, driver, conversationId, requestId, {
      label: "Booking proposal",
      check: (now) => checkBooking(this._evspot, driver, params, requestId, now),
      create: (display, when, now) => this._actions.create(driver.userId, conversationId, { params, paramsHash, display, ...when }, now),
    });
    return toActionDTO(action);
  }
}
