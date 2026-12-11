import type { DriverSession } from "../session/DriverSession.js";
import type { UpstreamCredentials } from "../session/UpstreamCredentials.js";

export interface IDriverAuthService {
  /** Asks the EV Spot server who these credentials belong to. Resolves only for a signed-in, unblocked driver. */
  verify(credentials: UpstreamCredentials, requestId?: string): Promise<DriverSession>;
}
