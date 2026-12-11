import type { AgentDatabase } from "../../../shared/config/db.js";
import type { IEvSpotClient } from "../../evspot/interfaces/IEvSpotClient.js";
import type { ILlmProvider } from "../../llm/interfaces/ILlmProvider.js";
import { type Probe, ReadinessFailure } from "../interfaces/IReadinessService.js";

/** The agent's own database answers a ping. */
export const databaseProbe =
  (db: Pick<AgentDatabase, "ping">): Probe =>
  async () => {
    if (!(await db.ping())) throw new ReadinessFailure("not connected");
  };

/** The EV Spot server answers GET /health. */
export const evspotProbe =
  (client: Pick<IEvSpotClient, "health">): Probe =>
  async (timeoutMs) => {
    await client.health(timeoutMs);
  };

/** The model server answers, and the configured model is installed. */
export const llmProbe =
  (llm: Pick<ILlmProvider, "health" | "provider">): Probe =>
  async (timeoutMs) => {
    const h = await llm.health(timeoutMs);
    if (!h.reachable) throw new ReadinessFailure(`${llm.provider} unreachable`);
    if (!h.modelAvailable) throw new ReadinessFailure(`model ${h.model} is not installed`);
    return `${llm.provider} ${h.model}`;
  };
