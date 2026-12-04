import { API_ROUTES } from "../constants/apiRoutes";
import type { ApiEnvelope, AuthResponseData, AuthUser, LoginData, SignupResult } from "../types/auth.types";
import type { SignupData } from "../types/auth.types";
import api from "./api";

/** One function per backend call. Unwraps the envelope and returns typed data to the page. */

/** Creates an unverified account and emails a code. No session until the code is entered. */
export const signUp = async (data: SignupData): Promise<SignupResult> => {
  const response = await api.post<ApiEnvelope<SignupResult>>(API_ROUTES.AUTH.REGISTER, data);
  return response.data.data!;
};

/** Checks the 6-digit code. Success means the account can log in; the caller sends the user to the login page. */
export const verifyEmail = async (email: string, code: string): Promise<void> => {
  await api.post(API_ROUTES.AUTH.VERIFY_EMAIL, { email, code });
};

/** Sends a new code. The server allows one every 30 seconds. */
export const resendVerificationCode = async (email: string): Promise<void> => {
  await api.post(API_ROUTES.AUTH.RESEND_CODE, { email });
};

export const logIn = async (data: LoginData): Promise<AuthUser> => {
  const response = await api.post<ApiEnvelope<AuthResponseData>>(API_ROUTES.AUTH.LOGIN, data);
  return response.data.data!.user;
};

/** Only an account with the admin role gets a session from this call. The server checks the role. */
export const adminLogIn = async (data: LoginData): Promise<AuthUser> => {
  const response = await api.post<ApiEnvelope<AuthResponseData>>(API_ROUTES.AUTH.ADMIN_LOGIN, data);
  return response.data.data!.user;
};

/** Google sign-in for an account that already exists. Returns the user, with a session in cookies. */
export const googleLogIn = async (accessToken: string): Promise<AuthUser> => {
  const response = await api.post<ApiEnvelope<AuthResponseData>>(API_ROUTES.AUTH.GOOGLE, { accessToken });
  return response.data.data!.user;
};

/** Google sign-up. Like email sign-up, the account is saved only after the emailed code is entered. */
export const googleSignUp = async (accessToken: string, role: "user" | "owner" = "user"): Promise<SignupResult> => {
  const response = await api.post<ApiEnvelope<SignupResult>>(API_ROUTES.AUTH.GOOGLE_SIGNUP, { accessToken, role });
  return response.data.data!;
};

/** Emails a reset code. The answer is the same whether or not the account exists. */
export const forgotPassword = async (email: string): Promise<void> => {
  await api.post(API_ROUTES.AUTH.FORGOT_PASSWORD, { email });
};

/** Checks the reset code. Returns a one-time token that allows exactly one password change. */
export const verifyResetCode = async (email: string, code: string): Promise<string> => {
  const response = await api.post<ApiEnvelope<{ resetToken: string }>>(API_ROUTES.AUTH.VERIFY_RESET_CODE, { email, code });
  return response.data.data!.resetToken;
};

/** Saves the new password. The server also signs the account out everywhere. */
export const resetPassword = async (email: string, resetToken: string, password: string): Promise<void> => {
  await api.post(API_ROUTES.AUTH.RESET_PASSWORD, { email, resetToken, password });
};

export const logOut = async (): Promise<void> => {
  await api.post(API_ROUTES.AUTH.LOGOUT);
};

/** The current user. A 401 is refreshed and retried by the interceptor before it ever reaches here. */
export const getMe = async (): Promise<AuthUser> => {
  const response = await api.get<ApiEnvelope<AuthResponseData>>(API_ROUTES.AUTH.ME);
  return response.data.data!.user;
};

/** Emails a code to the signed-in user's own address, so they can set a first password. */
export const requestSetPasswordCode = async (): Promise<void> => {
  await api.post(API_ROUTES.AUTH.SET_PASSWORD_CODE);
};

/** Checks the emailed code and saves the password. The session stays signed in. */
export const setPassword = async (code: string, password: string): Promise<void> => {
  await api.post(API_ROUTES.AUTH.SET_PASSWORD, { code, password });
};

/** Changes a password the account already has. Needs the current one. The session stays signed in. */
export const changePassword = async (currentPassword: string, newPassword: string): Promise<void> => {
  await api.post(API_ROUTES.AUTH.CHANGE_PASSWORD, { currentPassword, newPassword });
};
