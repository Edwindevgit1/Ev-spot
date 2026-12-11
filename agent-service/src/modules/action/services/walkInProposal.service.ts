import { randomUUID } from "node:crypto";
import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { ConversationRepository } from "../../conversation/repositories/conversation.repository.js";
import { toWalkInActionDTO, type WalkInActionDTO } from "../dtos/walkInAction.dto.js";
import type { PendingActionRepository } from "../repositories/pendingAction.repository.js";
import { parseWalkInParams } from "../rules/walkInParams.js";
import type { CreateWalkInProposalBody } from "../validations/action.validations.js";
import { type ProposalServiceOptions, runProposal } from "./proposalFlow.js";
import { checkWalkIn, type WalkInProposalReads } from "./walkInCheck.js";

/**
 * Makes a walk-in proposal: what the driver will be asked to approve. Bound to the verified driver, the conversation and the
 * exact params (station and car, by their hash). Every fact shown is read from EV Spot as the driver, now. Nothing is
 * requested: no walk-in is opened, no charger or slot is held, and no money moves. The owner chooses the charger and accepts
 * later. A new proposal (of either kind) supersedes the conversation's current proposal; one being approved, or whose outcome
 * is still unknown, is never replaced. The sequence is the booking proposal's own (proposalFlow.ts).
 */
export class WalkInProposalService {
  constructor(
    private _actions: PendingActionRepository,
    private _conversations: ConversationRepository,
    private _evspot: WalkInProposalReads,
    private _options: ProposalServiceOptions,
    private _logger: ILogger,
    private _clock: () => number = Date.now,
  ) {}

  async propose(driver: DriverSession, conversationId: string, body: CreateWalkInProposalBody, requestId: string = randomUUID()): Promise<WalkInActionDTO> {
    const { params, paramsHash } = parseWalkInParams({ stationId: body.stationId, carId: body.selectedCarId });
    const deps = { actions: this._actions, conversations: this._conversations, options: this._options, logger: this._logger, clock: this._clock };
    const action = await runProposal(deps, driver, conversationId, requestId, {
      label: "Walk-in proposal",
      check: (now) => checkWalkIn(this._evspot, driver, params, requestId, now),
      create: (display, when, now) => this._actions.create(driver.userId, conversationId, { kind: "walk_in", params, paramsHash, display, ...when }, now),
    });
    return toWalkInActionDTO(action);
  }
}
