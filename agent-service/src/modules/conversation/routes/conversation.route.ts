import { type RequestHandler, Router } from "express";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { ConversationController } from "../controllers/conversation.controller.js";
import type { ConversationService } from "../services/conversation.service.js";
import { createConversationSchema, deleteConversationSchema, getConversationSchema, listConversationsSchema, postMessageSchema, selectStationSchema } from "../validations/conversation.validations.js";

/** /conversations. Mounted by app.ts behind the driver guards. `turnLimit` caps chat turns per driver (each costs model time). */
export const createConversationRouter = (service: ConversationService, turnLimit: RequestHandler): Router => {
  const router = Router();
  const c = new ConversationController(service);
  router.post("/", validateRequest(createConversationSchema), c.create);
  router.get("/", validateRequest(listConversationsSchema), c.list);
  router.get("/:id", validateRequest(getConversationSchema), c.get);
  router.delete("/:id", validateRequest(deleteConversationSchema), c.remove);
  router.post("/:id/messages", turnLimit, validateRequest(postMessageSchema), c.postMessage);
  router.post("/:id/select-station", validateRequest(selectStationSchema), c.selectStation);
  return router;
};
