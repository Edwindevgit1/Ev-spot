export type AgentConfig = {
  /** Shared with the agent service, so its calls are rate-limited per driver. Grants no permission. Unset: no call counts as the agent's. */
  serviceKey?: string;
};
