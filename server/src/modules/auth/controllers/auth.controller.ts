import type { Request, Response } from "express";
import { REFRESH_COOKIE } from "../../../shared/constants/cookies.js";
import { AUTH_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import type {
  IAuthResponseDTO,
  ILoginRequestDTO,
  ILoginServiceResult,
  IRegisterRequestDTO,
  IRegisterResponseDTO,
  IResendCodeRequestDTO,
  IVerifyEmailRequestDTO,
} from "../dtos/auth.dto.js";
import type { IGoogleLoginRequestDTO, IGoogleSignUpRequestDTO } from "../dtos/google.dto.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IAuthService } from "../interfaces/service/auth/IAuthService.js";
import { toUserResponseDTO } from "../mappers/user.mapper.js";
import { clearAuthCookies, setAuthCookies } from "../../../shared/utils/authCookies.js";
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
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    try {
      if (!token) throw new AppError(AUTH_MESSAGES.REFRESH_FAILED, StatusCode.UNAUTHORIZED, "UNAUTHENTICATED");
      const result = await this._authService.refreshToken(token, this.meta(req));
      this.respondWithSession(res, StatusCode.OK, AUTH_MESSAGES.TOKEN_REFRESHED, result);
    } catch (e) {
      // A refresh that fails leaves no usable cookies behind.
      if (e instanceof AppError && e.statusCode === StatusCode.UNAUTHORIZED) clearAuthCookies(res);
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

  logout = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._authService.logout(req.cookies?.[REFRESH_COOKIE] as string | undefined);
    clearAuthCookies(res);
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
    setAuthCookies(res, result.accessToken, result.refreshToken);
    ResponseHelper.success<IAuthResponseDTO>(res, status, message, { user: toUserResponseDTO(result.user) });
  }
}
