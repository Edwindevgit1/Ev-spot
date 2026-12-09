import { API_URL } from "./seed";

/** Starts every run from the same seeded data, even if the API server was left over from an earlier run. */
export default async function globalSetup(): Promise<void> {
  const res = await fetch(`${API_URL}/__e2e/reset`, { method: "POST" });
  if (!res.ok) throw new Error(`Could not reset the E2E database: HTTP ${res.status}`);
}
