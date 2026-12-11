import { type RequestHandler, Router } from "express";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { ActionController } from "../controllers/action.controller.js";
import type { ApprovalService } from "../services/approval.service.js";
import type { ProposalService } from "../services/proposal.service.js";
import type { WalkInApprovalService } from "../services/walkInApproval.service.js";
import type { WalkInProposalService } from "../services/walkInProposal.service.js";
import { approveActionSchema, createProposalSchema, createWalkInProposalSchema, rejectActionSchema } from "../validations/action.validations.js";

/**
 * Booking and walk-in proposals and the approval of bookings, under /conversations. Mounted by app.ts behind the driver
 * guards. The limits are per driver: proposals (of either kind, one budget) about 20 a minute, approvals about 10 a minute.
 */
export const createActionRouter = (
  proposals: ProposalService,
  approvals: ApprovalService,
  limits: { propose: RequestHandler; approve: RequestHandler },
  walkInProposals?: WalkInProposalService,
  walkInApprovals?: WalkInApprovalService,
): Router => {
  const router = Router();
  const c = new ActionController(proposals, approvals, walkInProposals, walkInApprovals);
  router.post("/:id/booking-proposals", limits.propose, validateRequest(createProposalSchema), c.propose);
  if (walkInProposals) router.post("/:id/walk-in-proposals", limits.propose, validateRequest(createWalkInProposalSchema), c.proposeWalkIn);
  router.post("/:id/actions/:actionId/approve", limits.approve, validateRequest(approveActionSchema), c.approve);
  router.post("/:id/actions/:actionId/reject", validateRequest(rejectActionSchema), c.reject);
  // Walk-ins have their own routes and service: the booking routes above never reach a walk-in action, nor these a booking.
  if (walkInApprovals) {
    router.post("/:id/walk-in-actions/:actionId/approve", limits.approve, validateRequest(approveActionSchema), c.approveWalkIn);
    router.post("/:id/walk-in-actions/:actionId/reject", validateRequest(rejectActionSchema), c.rejectWalkIn);
  }
  return router;
};
