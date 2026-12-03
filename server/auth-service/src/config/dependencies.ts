/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middleware (take services).
 */
import { AuthController } from "../controllers/auth.controller.js";
import { AuthMiddleware } from "../middlewares/auth.middleware.js";
import { SessionRepository } from "../repositories/session/session.repository.js";
import { UserRepository } from "../repositories/user/user.repository.js";
import { AuthService } from "../services/auth/auth.service.js";
import { BcryptPasswordHasher } from "../services/auth/bcryptPasswordHasher.js";
import { TokenService } from "../services/auth/token.service.js";

const userRepository = new UserRepository();
const sessionRepository = new SessionRepository();
const tokenService = new TokenService();
const passwordHasher = new BcryptPasswordHasher();

const authService = new AuthService(userRepository, sessionRepository, tokenService, passwordHasher);

export const authController = new AuthController(authService);
export const authMiddleware = new AuthMiddleware(tokenService);
