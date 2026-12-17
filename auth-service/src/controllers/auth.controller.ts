import type { NextResponse } from "next/server";
import { ADMIN_SESSION_KEY, sessionCookieNames } from "@/constants/cookies";
import { ERROR_CODES } from "@/constants/errorCodes";
import { AUTH_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type {
  IAuthResponseDTO,
  IChangePasswordRequestDTO,
  IForgotPasswordRequestDTO,
  ILoginRequestDTO,
  ILoginServiceResult,
  IRegisterRequestDTO,
  IRegisterResponseDTO,
  IRequestMeta,
  IResendCodeRequestDTO,
  IResetPasswordRequestDTO,
  IResetTokenResponseDTO,
  ISetPasswordRequestDTO,
  IVerifyEmailRequestDTO,
  IVerifyResetCodeRequestDTO,
} from "@/dtos/auth.dto";
import type { IGoogleLoginRequestDTO, IGoogleSignUpRequestDTO } from "@/dtos/google.dto";
import { AppError } from "@/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IAuthService } from "@/interfaces/service/auth/IAuthService";
import { toUserResponseDTO } from "@/mappers/user.mapper";
import { ResponseError } from "@/middlewares/error.middleware";
import type { AuthCookies } from "@/utils/authCookies";
import { ResponseHelper } from "@/utils/ResponseHelper";
import { resolveSessionKey } from "@/utils/sessionRole";

/** HTTP only: reads the request, calls the service, sets cookies, shapes the response. No business rules. */
export class AuthController {
  constructor(
    private _authService: IAuthService,
    private _cookies: AuthCookies,
  ) {}

  register = async (req: IHttpRequest): Promise<NextResponse> => {
    const result = await this._authService.register(req.body as IRegisterRequestDTO);
    // No cookies here: the account can't be used until the emailed code is entered.
    return ResponseHelper.success<IRegisterResponseDTO>(StatusCode.CREATED, AUTH_MESSAGES.REGISTER_SUCCESS, result);
  };

  verifyEmail = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.verifyEmail(req.body as IVerifyEmailRequestDTO);
    return ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.EMAIL_VERIFIED);
  };

  resendVerificationCode = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.resendVerificationCode(req.body as IResendCodeRequestDTO);
    return ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.CODE_SENT);
  };

  login = async (req: IHttpRequest): Promise<NextResponse> => {
    return this.respondWithSession(AUTH_MESSAGES.LOGIN_SUCCESS, await this._authService.login(req.body as ILoginRequestDTO, this.meta(req)));
  };

  adminLogin = async (req: IHttpRequest): Promise<NextResponse> => {
    return this.respondWithSession(AUTH_MESSAGES.LOGIN_SUCCESS, await this._authService.adminLogin(req.body as ILoginRequestDTO, this.meta(req)));
  };

  googleLogin = async (req: IHttpRequest): Promise<NextResponse> => {
    return this.respondWithSession(AUTH_MESSAGES.LOGIN_SUCCESS, await this._authService.googleLogin(req.body as IGoogleLoginRequestDTO, this.meta(req)));
  };

  googleSignUp = async (req: IHttpRequest): Promise<NextResponse> => {
    const result = await this._authService.googleSignUp(req.body as IGoogleSignUpRequestDTO);
    return ResponseHelper.success<IRegisterResponseDTO>(StatusCode.CREATED, AUTH_MESSAGES.REGISTER_SUCCESS, result);
  };

  refreshToken = async (req: IHttpRequest): Promise<NextResponse> => {
    const key = resolveSessionKey(req);
    const token = key ? req.cookies[sessionCookieNames(key).refresh] : undefined;
    try {
      if (!token) throw new AppError(AUTH_MESSAGES.REFRESH_FAILED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED);
      return this.respondWithSession(AUTH_MESSAGES.TOKEN_REFRESHED, await this._authService.refreshToken(token, this.meta(req)));
    } catch (e) {
      // A refresh that fails leaves no usable cookies behind.
      if (key && e instanceof AppError && e.statusCode === StatusCode.UNAUTHORIZED) throw new ResponseError(e, (res) => this._cookies.clear(res, key));
      throw e;
    }
  };

  forgotPassword = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.requestPasswordReset(req.body as IForgotPasswordRequestDTO);
    return ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.PASSWORD_RESET_CODE_SENT);
  };

  verifyResetCode = async (req: IHttpRequest): Promise<NextResponse> => {
    const result = await this._authService.verifyResetCode(req.body as IVerifyResetCodeRequestDTO);
    return ResponseHelper.success<IResetTokenResponseDTO>(StatusCode.OK, AUTH_MESSAGES.RESET_CODE_VERIFIED, result);
  };

  resetPassword = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.resetPassword(req.body as IResetPasswordRequestDTO);
    return ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.PASSWORD_RESET_SUCCESS);
  };

  requestSetPassword = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.requestSetPassword(req.user!.userId);
    return ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.SET_PASSWORD_CODE_SENT);
  };

  setPassword = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.setPassword(req.user!.userId, req.body as ISetPasswordRequestDTO);
    return ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.PASSWORD_SET);
  };

  changePassword = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._authService.changePassword(req.user!.userId, req.body as IChangePasswordRequestDTO);
    return ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.PASSWORD_CHANGED);
  };

  logout = async (req: IHttpRequest): Promise<NextResponse> => {
    // Only this session ends. Each driver, owner and the admin in one browser stay independent.
    const key = resolveSessionKey(req);
    if (key) await this._authService.logout(req.cookies[sessionCookieNames(key).refresh]);
    const res = ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.LOGOUT_SUCCESS);
    if (key) this._cookies.clear(res, key);
    return res;
  };

  getMe = async (req: IHttpRequest): Promise<NextResponse> => {
    const user = await this._authService.getMe(req.user!.userId);
    return ResponseHelper.success<IAuthResponseDTO>(StatusCode.OK, AUTH_MESSAGES.USER_FETCHED_SUCCESS, { user: toUserResponseDTO(user) });
  };

  getAdminMe = async (req: IHttpRequest): Promise<NextResponse> => {
    const user = await this._authService.getAdminMe(req.user!.userId);
    return ResponseHelper.success<IAuthResponseDTO>(StatusCode.OK, AUTH_MESSAGES.USER_FETCHED_SUCCESS, { user: toUserResponseDTO(user) });
  };

  // ---- private ----
  private meta(req: IHttpRequest): IRequestMeta {
    return { userAgent: req.headers.get("user-agent") ?? undefined };
  }

  /** Tokens go into httpOnly cookies. The JSON body carries only the user DTO. */
  private respondWithSession(message: string, result: ILoginServiceResult): NextResponse {
    const key = result.user.role === "admin" ? ADMIN_SESSION_KEY : result.user._id.toString();
    const res = ResponseHelper.success<IAuthResponseDTO>(StatusCode.OK, message, { user: toUserResponseDTO(result.user) });
    this._cookies.set(res, key, result.accessToken, result.refreshToken);
    return res;
  }
}
