import { Conversation } from "./conversation.model.js";
import { Message } from "./message.model.js";
import { ToolExecution } from "./toolExecution.model.js";
import { PendingAction } from "../../action/models/pendingAction.model.js";

/**
 * Builds the agent's indexes (unique, TTL) before traffic is accepted. createIndexes only adds missing indexes; it never
 * drops one. The unique indexes are what make duplicate sends and duplicate answers impossible, so they must exist.
 */
export const ensureAgentIndexes = async (): Promise<void> => {
  await Promise.all([Conversation.createIndexes(), Message.createIndexes(), ToolExecution.createIndexes(), PendingAction.createIndexes()]);
};
