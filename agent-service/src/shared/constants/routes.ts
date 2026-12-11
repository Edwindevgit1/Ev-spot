/**
 * The agent's routes. The web app reaches them as /api/agent/<route>: the Vite dev proxy (and the production reverse
 * proxy) strips /api/agent, the same way /api/<feature> is stripped for the EV Spot server.
 */
export const ROUTES = {
  /** Liveness: the process is up. No dependency is checked. */
  HEALTH: "/health",
  /** Readiness: MongoDB, the EV Spot server and Ollama (with the configured model) can all be reached. */
  READY: "/ready",
  /** The signed-in driver, as verified by the EV Spot server. */
  SESSION: "/session",
  /** The driver's conversations with the assistant. */
  CONVERSATIONS: "/conversations",
} as const;

/** The only routes that answer without a driver session: probes for the orchestrator. Everything else is a driver route. */
export const PUBLIC_ROUTES: readonly string[] = [ROUTES.HEALTH, ROUTES.READY];

/** EV Spot server endpoints this service calls. Ids are inserted with encodeURIComponent, after validation. */
export const EVSPOT_ROUTES = {
  HEALTH: "/health",
  AUTH_ME: "/auth/me",
  CARS: "/cars",
  NEARBY_STATIONS: (carId: string) => `/cars/${encodeURIComponent(carId)}/nearby-stations`,
  CHARGER_AVAILABILITY: "/map/stations/availability",
  BOOKING_SLOTS: "/bookings/slots",
  BOOKINGS: "/bookings",
  WALK_INS: "/walk-ins",
  BOOKING_REQUEST_CLOSE: (clientRequestId: string) => `/bookings/requests/${encodeURIComponent(clientRequestId)}/close`,
  BOOKING_QUOTE: "/bookings/quote",
  WALLET: "/wallet",
  ROUTE: "/map/route",
} as const;

/** Header carrying the agent key to the EV Spot server (server/src/shared/middlewares/agentService.middleware.ts). */
export const AGENT_KEY_HEADER = "x-evspot-agent-key";
