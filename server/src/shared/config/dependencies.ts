/*
 * Composition root. The only place that knows which concrete class implements which interface.
 * Repositories -> services (take repositories) -> controllers and middleware (take services).
 */
import { AuthController } from "../../modules/auth/controllers/auth.controller.js";
import { env } from "./env.js";
import { jwtConfig } from "./jwt.js";
import { AuthMiddleware } from "../middlewares/auth.middleware.js";
import { SessionRepository } from "../../modules/auth/repositories/session/session.repository.js";
import { UserRepository } from "../../modules/auth/repositories/user/user.repository.js";
import { AuthService } from "../../modules/auth/services/auth/auth.service.js";
import { BcryptPasswordHasher } from "../../modules/auth/services/auth/bcryptPasswordHasher.js";
import { TokenService } from "../../modules/auth/services/auth/token.service.js";

const userRepository = new UserRepository();
const sessionRepository = new SessionRepository();
const tokenService = new TokenService(jwtConfig);
const passwordHasher = new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS);

const authService = new AuthService(userRepository, sessionRepository, tokenService, passwordHasher, jwtConfig.refreshExpiresInDays);

export const authController = new AuthController(authService);
export const authMiddleware = new AuthMiddleware(tokenService);
