import { type RequestHandler, Router } from "express";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { ActionController } from "../controllers/action.controller.js";
import type { ApprovalService } from "../services/approval.service.js";
import type { ProposalService } from "../services/proposal.service.js";
import { approveActionSchema, createProposalSchema, rejectActionSchema } from "../validations/action.validations.js";

/**
 * Booking proposals and their approval, under /conversations. Mounted by app.ts behind the driver guards. The limits are
 * per driver: proposals about 20 a minute, approvals about 10 a minute.
 */
export const createActionRouter = (proposals: ProposalService, approvals: ApprovalService, limits: { propose: RequestHandler; approve: RequestHandler }): Router => {
  const router = Router();
  const c = new ActionController(proposals, approvals);
  router.post("/:id/booking-proposals", limits.propose, validateRequest(createProposalSchema), c.propose);
  router.post("/:id/actions/:actionId/approve", limits.approve, validateRequest(approveActionSchema), c.approve);
  router.post("/:id/actions/:actionId/reject", validateRequest(rejectActionSchema), c.reject);
  return router;
};
