import cookieParser from "cookie-parser";
import express, { type Application, Router } from "express";
import helmet from "helmet";
import type { TrustProxy } from "./shared/config/trustProxy.js";
import { ERROR_CODES } from "./shared/constants/errorCodes.js";
import { COMMON_MESSAGES } from "./shared/constants/messages.js";
import { ROUTES } from "./shared/constants/routes.js";
import { StatusCode } from "./shared/constants/statusCode.js";
import { AppError } from "./shared/errors/AppError.js";
import { errorMiddleware } from "./shared/middlewares/error.middleware.js";
import { driverRateLimiter, ipRateLimiter } from "./shared/middlewares/rateLimit.middleware.js";
import { requestId } from "./shared/middlewares/requestId.middleware.js";
import type { IDriverAuthService } from "./modules/auth/interfaces/IDriverAuthService.js";
import { authenticateDriver } from "./modules/auth/middlewares/authenticateDriver.js";
import { createSessionRouter } from "./modules/auth/routes/session.route.js";
import { createActionRouter } from "./modules/action/routes/action.route.js";
import type { ApprovalService } from "./modules/action/services/approval.service.js";
import type { ProposalService } from "./modules/action/services/proposal.service.js";
import type { WalkInApprovalService } from "./modules/action/services/walkInApproval.service.js";
import type { WalkInProposalService } from "./modules/action/services/walkInProposal.service.js";
import { createConversationRouter } from "./modules/conversation/routes/conversation.route.js";
import type { ConversationService } from "./modules/conversation/services/conversation.service.js";
import { createHealthRouter } from "./modules/health/routes/health.route.js";
import type { IReadinessService } from "./modules/health/interfaces/IReadinessService.js";

export interface AppDependencies {
  driverAuth: IDriverAuthService;
  conversations: ConversationService;
  /** Booking proposals and their approval. Optional so apps built for other tests need not provide them; production always does. */
  /** Booking proposals and approvals; the walk-in proposal service when walk-in proposals are served. */
  actions?: { proposals: ProposalService; approvals: ApprovalService; walkInProposals?: WalkInProposalService; walkInApprovals?: WalkInApprovalService };
  /** Chat turns per driver per minute. */
  turnsPerMinute: number;
  readiness: IReadinessService;
  /** Express "trust proxy": a hop count or the proxies' addresses (TRUST_PROXY). None in development. */
  trustProxy: TrustProxy;
  /** Off in tests unless a test turns them on. */
  rateLimits: boolean;
}

/** Per address, in front of authentication: bounds how often one address can make this service ask the EV Spot server about a session. */
const AUTH_ATTEMPTS_PER_MINUTE = 120;
/** Per signed-in driver. Phase 4 adds a tighter limit for chat turns, which cost a model call each. */
const DRIVER_REQUESTS_PER_MINUTE = 60;
/** Booking proposals and approvals per driver per minute (Phase 5 plan). */
const PROPOSALS_PER_MINUTE = 20;
const APPROVALS_PER_MINUTE = 10;

/**
 * The agent service's Express app. Built from its dependencies so tests can run it with fakes.
 *
 * There is no CORS middleware on purpose: the browser reaches this service only through the web app's own origin
 * (/api/agent, via the Vite proxy or the production reverse proxy), the same way it reaches the EV Spot server.
 */
export function createApp(deps: AppDependencies): Application {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", deps.trustProxy);

  app.use(helmet());
  app.use(requestId);
  app.use(express.json({ limit: "16kb" }));
  app.use(cookieParser());

  app.use(createHealthRouter(deps.readiness));

  // Every driver route: cap per address, verify the driver with the EV Spot server, then cap per driver.
  const driverGuards = [ipRateLimiter(AUTH_ATTEMPTS_PER_MINUTE, 60_000, deps.rateLimits), authenticateDriver(deps.driverAuth), driverRateLimiter(DRIVER_REQUESTS_PER_MINUTE, 60_000, deps.rateLimits)];
  // Every driver route is mounted here, behind the same guards, for every method. Only PUBLIC_ROUTES are left open.
  const turnLimit = driverRateLimiter(deps.turnsPerMinute, 60_000, deps.rateLimits);
  // The conversation routes and, under the same path, the booking-action routes: one router, so each request passes the
  // guards (session check, per-driver limit) once.
  const conversationRoutes = Router();
  conversationRoutes.use(createConversationRouter(deps.conversations, turnLimit));
  if (deps.actions) {
    conversationRoutes.use(
      createActionRouter(
        deps.actions.proposals,
        deps.actions.approvals,
        {
          propose: driverRateLimiter(PROPOSALS_PER_MINUTE, 60_000, deps.rateLimits),
          approve: driverRateLimiter(APPROVALS_PER_MINUTE, 60_000, deps.rateLimits),
        },
        deps.actions.walkInProposals,
        deps.actions.walkInApprovals,
      ),
    );
  }
  const driverRoutes: [string, Router][] = [
    [ROUTES.SESSION, createSessionRouter()],
    [ROUTES.CONVERSATIONS, conversationRoutes],
  ];
  for (const [path, router] of driverRoutes) app.use(path, ...driverGuards, router);

  app.use((_req, _res, next) => next(new AppError(COMMON_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)));
  app.use(errorMiddleware);
  return app;
}
