import type { TokenPayload } from "../../../modules/auth/interfaces/service/auth/ITokenService.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by AuthMiddleware.authenticate. */
      user?: TokenPayload;
    }
  }
}

export {};
