/*
 * The agent service's test doubles (agent-service/src/test/e2e_doubles.py), as the tests drive them. The agent service, the
 * EV Spot API and the client are real; only the language model is scripted, and one booking answer can be lost or delayed.
 */
export const DOUBLES_URL = "http://localhost:4103";

/** One model answer: a tool call, or a sentence. */
export type ModelStep = { tool: string; args?: Record<string, unknown> } | { say: string };

async function post(path: string, body: unknown = {}): Promise<unknown> {
  const res = await fetch(`${DOUBLES_URL}/__doubles/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`doubles ${path}: HTTP ${res.status}`);
  return res.json();
}

export const doubles = {
  /** What the model answers next, in order. A turn with a tool needs two steps: the tool call, then a sentence. */
  model: (...steps: ModelStep[]) => post("llm", { steps }),
  /** The next POST /bookings reaches the real server, which makes the booking; then its answer is lost, or held for `ms`. */
  loseNextBookingAnswer: () => post("booking-fault", { mode: "lose" }),
  holdNextBookingAnswer: (ms: number) => post("booking-fault", { mode: "hold", ms }),
  /** The next POST /walk-ins reaches the real server, which makes the walk-in; then its answer is lost, or held for `ms`. */
  loseNextWalkInAnswer: () => post("walk-in-fault", { mode: "lose" }),
  holdNextWalkInAnswer: (ms: number) => post("walk-in-fault", { mode: "hold", ms }),
  /** While true, a POST /walk-ins is lost on its way to EV Spot: nothing is made. */
  walkInsOffline: (offline: boolean) => post("walk-ins-offline", { offline }),
  /** How many POST /walk-ins reached the real server since the last reset. */
  walkInsPosted: async () => ((await (await fetch(`${DOUBLES_URL}/__doubles/walk-ins-posted`)).json()) as { count: number }).count,
  /** Time passes for the agent service's open requests: their approval deadline moves `minutes` into the past (throwaway agent database only). */
  ageOpenRequests: (minutes: number) => post("age-actions", { minutes }),
  /** How many POST /bookings reached the real server since the last reset. */
  bookingsPosted: async () => ((await (await fetch(`${DOUBLES_URL}/__doubles/bookings-posted`)).json()) as { count: number }).count,
  /** The query of every slot read the agent service sent to EV Spot since the last reset. */
  slotsAsked: async () => ((await (await fetch(`${DOUBLES_URL}/__doubles/slots-asked`)).json()) as { asked: { date: string; chargerIndex?: string }[] }).asked,
  reset: () => post("reset"),
};
