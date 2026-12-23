import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope, AuthResponseData, AuthUser } from "../../../types/auth.types";

/** Account calls for the signed-in user. Sign-in, sign-up and reset are in the auth module. */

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

/** The signed-in user's profile (server user module). */
export const getProfile = async (): Promise<AuthUser> => {
  const response = await api.get<ApiEnvelope<AuthResponseData>>(API_ROUTES.USER.PROFILE);
  return response.data.data!.user;
};

/** Updates name and/or phone. An empty phone removes it (owners cannot). */
export const updateProfile = async (data: { name?: string; phone?: string }): Promise<AuthUser> => {
  const response = await api.patch<ApiEnvelope<AuthResponseData>>(API_ROUTES.USER.PROFILE, data);
  return response.data.data!.user;
};
