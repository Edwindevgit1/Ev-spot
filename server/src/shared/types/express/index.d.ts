import type { TokenPayload } from "../../../modules/auth/interfaces/service/auth/ITokenService.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by AuthMiddleware.authenticate. */
      user?: TokenPayload;
      /** Set by agentServiceIdentity: the call came from the agent service (valid shared key). Affects rate-limit keys only. */
      viaAgent?: boolean;
    }
  }
}

export {};
