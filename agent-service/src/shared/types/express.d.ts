import type { DriverSession } from "../../modules/auth/session/DriverSession.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by authenticateDriver: the driver as the EV Spot server verified them during this request. */
      driver?: DriverSession;
      /** Set by the request-id middleware. Sent on to the EV Spot server and returned in X-Request-Id. */
      requestId?: string;
    }
  }
}

export {};
