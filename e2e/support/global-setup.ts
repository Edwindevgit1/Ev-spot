import { API_URL } from "./seed";

import { DOUBLES_URL } from "./agentDoubles";

/** Starts every run from the same seeded data, and an empty agent database, even if a server was left over from an earlier run. */
export default async function globalSetup(): Promise<void> {
  const res = await fetch(`${API_URL}/__e2e/reset`, { method: "POST" });
  if (!res.ok) throw new Error(`Could not reset the E2E database: HTTP ${res.status}`);
  const agent = await fetch(`${DOUBLES_URL}/__doubles/reset`, { method: "POST" });
  if (!agent.ok) throw new Error(`Could not reset the agent's E2E database: HTTP ${agent.status}`);
}
