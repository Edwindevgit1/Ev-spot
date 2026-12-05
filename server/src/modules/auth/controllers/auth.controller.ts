import type { Request, Response } from "express";
import { sessionCookieNames } from "../../../shared/constants/cookies.js";
import { AUTH_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import type {
  IAuthResponseDTO,
  ILoginRequestDTO,
  ILoginServiceResult,
  IForgotPasswordRequestDTO,
  IRegisterRequestDTO,
  IRegisterResponseDTO,
  IResendCodeRequestDTO,
  IResetPasswordRequestDTO,
  ISetPasswordRequestDTO,
  IChangePasswordRequestDTO,
  IResetTokenResponseDTO,
  IVerifyResetCodeRequestDTO,
  IVerifyEmailRequestDTO,
} from "../dtos/auth.dto.js";
import type { IGoogleLoginRequestDTO, IGoogleSignUpRequestDTO } from "../dtos/google.dto.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IAuthService } from "../interfaces/service/auth/IAuthService.js";
import { toUserResponseDTO } from "../mappers/user.mapper.js";
import { clearAuthCookies, setAuthCookies } from "../../../shared/utils/authCookies.js";
import { resolveSessionKey } from "../../../shared/utils/sessionRole.js";
import { ADMIN_SESSION_KEY } from "../../../shared/constants/cookies.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";

/** HTTP only: reads the request, calls the service, sets cookies, shapes the response. No business rules. */
export class AuthController {
  constructor(private _authService: IAuthService) {}

  register = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const result = await this._authService.register(req.body as IRegisterRequestDTO);
    // No cookies here: the account can't be used until the emailed code is entered.
    ResponseHelper.success<IRegisterResponseDTO>(res, StatusCode.CREATED, AUTH_MESSAGES.REGISTER_SUCCESS, result);
  });

  verifyEmail = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._authService.verifyEmail(req.body as IVerifyEmailRequestDTO);
    ResponseHelper.success(res, StatusCode.OK, AUTH_MESSAGES.EMAIL_VERIFIED);
  });

  resendVerificationCode = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._authService.resendVerificationCode(req.body as IResendCodeRequestDTO);
    ResponseHelper.success(res, StatusCode.OK, AUTH_MESSAGES.CODE_SENT);
  });

  login = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const result = await this._authService.login(req.body as ILoginRequestDTO, this.meta(req));
    this.respondWithSession(res, StatusCode.OK, AUTH_MESSAGES.LOGIN_SUCCESS, result);
  });

  adminLogin = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const result = await this._authService.adminLogin(req.body as ILoginRequestDTO, this.meta(req));
    this.respondWithSession(res, StatusCode.OK, AUTH_MESSAGES.LOGIN_SUCCESS, result);
  });

  refreshToken = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const key = resolveSessionKey(req);
    const token = key ? (req.cookies?.[sessionCookieNames(key).refresh] as string | undefined) : undefined;
    try {
      if (!key || !token) throw new AppError(AUTH_MESSAGES.REFRESH_FAILED, StatusCode.UNAUTHORIZED, "UNAUTHENTICATED");
      const result = await this._authService.refreshToken(token, this.meta(req));
      this.respondWithSession(res, StatusCode.OK, AUTH_MESSAGES.TOKEN_REFRESHED, result);
    } catch (e) {
      // A refresh that fails leaves no usable cookies behind.
      if (key && e instanceof AppError && e.statusCode === StatusCode.UNAUTHORIZED) clearAuthCookies(res, key);
      throw e;
    }
  });

  googleLogin = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const result = await this._authService.googleLogin(req.body as IGoogleLoginRequestDTO, this.meta(req));
    this.respondWithSession(res, StatusCode.OK, AUTH_MESSAGES.LOGIN_SUCCESS, result);
  });

  googleSignUp = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const result = await this._authService.googleSignUp(req.body as IGoogleSignUpRequestDTO);
    ResponseHelper.success<IRegisterResponseDTO>(res, StatusCode.CREATED, AUTH_MESSAGES.REGISTER_SUCCESS, result);
  });

  forgotPassword = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._authService.requestPasswordReset(req.body as IForgotPasswordRequestDTO);
    ResponseHelper.success(res, StatusCode.OK, AUTH_MESSAGES.PASSWORD_RESET_CODE_SENT);
  });

  verifyResetCode = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const result = await this._authService.verifyResetCode(req.body as IVerifyResetCodeRequestDTO);
    ResponseHelper.success<IResetTokenResponseDTO>(res, StatusCode.OK, AUTH_MESSAGES.RESET_CODE_VERIFIED, result);
  });

  resetPassword = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._authService.resetPassword(req.body as IResetPasswordRequestDTO);
    ResponseHelper.success(res, StatusCode.OK, AUTH_MESSAGES.PASSWORD_RESET_SUCCESS);
  });

  requestSetPassword = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._authService.requestSetPassword(req.user!.userId);
    ResponseHelper.success(res, StatusCode.OK, AUTH_MESSAGES.SET_PASSWORD_CODE_SENT);
  });

  setPassword = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._authService.setPassword(req.user!.userId, req.body as ISetPasswordRequestDTO);
    ResponseHelper.success(res, StatusCode.OK, AUTH_MESSAGES.PASSWORD_SET);
  });

  changePassword = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._authService.changePassword(req.user!.userId, req.body as IChangePasswordRequestDTO);
    ResponseHelper.success(res, StatusCode.OK, AUTH_MESSAGES.PASSWORD_CHANGED);
  });

  logout = catchAsync(async (req: Request, res: Response): Promise<void> => {
    // Only this session ends. Each driver, owner and the admin in one browser stay independent.
    const key = resolveSessionKey(req);
    if (key) {
      await this._authService.logout(req.cookies?.[sessionCookieNames(key).refresh] as string | undefined);
      clearAuthCookies(res, key);
    }
    ResponseHelper.success(res, StatusCode.OK, AUTH_MESSAGES.LOGOUT_SUCCESS);
  });

  getMe = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._authService.getMe(req.user!.userId);
    ResponseHelper.success<IAuthResponseDTO>(res, StatusCode.OK, AUTH_MESSAGES.USER_FETCHED_SUCCESS, { user: toUserResponseDTO(user) });
  });

  getAdminMe = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._authService.getAdminMe(req.user!.userId);
    ResponseHelper.success<IAuthResponseDTO>(res, StatusCode.OK, AUTH_MESSAGES.USER_FETCHED_SUCCESS, { user: toUserResponseDTO(user) });
  });

  // ---- private ----
  private meta(req: Request) {
    return { userAgent: req.get("user-agent") };
  }

  /** Tokens go into httpOnly cookies. The JSON body carries only the user DTO. */
  private respondWithSession(res: Response, status: number, message: string, result: ILoginServiceResult): void {
    const key = result.user.role === "admin" ? ADMIN_SESSION_KEY : result.user._id.toString();
    setAuthCookies(res, key, result.accessToken, result.refreshToken);
    ResponseHelper.success<IAuthResponseDTO>(res, status, message, { user: toUserResponseDTO(result.user) });
  }
}
