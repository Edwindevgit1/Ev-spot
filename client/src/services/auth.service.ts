import { API_ROUTES } from "../constants/apiRoutes";
import type { ApiEnvelope, AuthResponseData, AuthUser, LoginData } from "../types/auth.types";
import type { SignupData } from "../types/auth.types";
import api from "./api";

/** One function per backend call. Unwraps the envelope and returns typed data to the page. */

export const signUp = async (data: SignupData): Promise<AuthUser> => {
  const response = await api.post<ApiEnvelope<AuthResponseData>>(API_ROUTES.AUTH.REGISTER, data);
  return response.data.data!.user;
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

export const logOut = async (): Promise<void> => {
  await api.post(API_ROUTES.AUTH.LOGOUT);
};

/** The current user. A 401 is refreshed and retried by the interceptor before it ever reaches here. */
export const getMe = async (): Promise<AuthUser> => {
  const response = await api.get<ApiEnvelope<AuthResponseData>>(API_ROUTES.AUTH.ME);
  return response.data.data!.user;
};
