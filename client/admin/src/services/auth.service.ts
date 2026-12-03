import { API_ROUTES } from "../constants/apiRoutes";
import type { ApiEnvelope, AuthResponseData, AuthUser, LoginData } from "../types/auth.types";
import api from "./api";

/** Only an account with the admin role gets a session from this call. */
export const adminLogIn = async (data: LoginData): Promise<AuthUser> => {
  const response = await api.post<ApiEnvelope<AuthResponseData>>(API_ROUTES.AUTH.LOGIN, data);
  return response.data.data!.user;
};

export const logOut = async (): Promise<void> => {
  await api.post(API_ROUTES.AUTH.LOGOUT);
};

/**
 * The signed-in admin. The server confirms the role: a 403 means someone else's session is in this
 * browser (cookies are shared across localhost ports), which counts as signed out here.
 */
export const getAdminMe = async (): Promise<AuthUser> => {
  const response = await api.get<ApiEnvelope<AuthResponseData>>(API_ROUTES.AUTH.ME);
  return response.data.data!.user;
};
