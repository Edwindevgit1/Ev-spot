import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";
import { API_BASE_URL } from "../config/env";
import { notify } from "../lib/notify";
import { AUTH_MESSAGES } from "../constants/messages";
import { API_ROUTES } from "../constants/apiRoutes";
import { clearCredentials, userLoggedOut } from "../redux/authSlice";
import { store } from "../redux/store";
import { isServerUnavailable, markShown } from "../utils/apiError";
import { forgetSessionAccount, getSessionKey, rememberSessionAccount } from "../utils/sessionRole";
import type { ApiEnvelope, AuthResponseData } from "../types/auth.types";

declare module "axios" {
  export interface AxiosRequestConfig {
    /** A background read the page works without: a failure is not shown to the person. */
    quiet?: boolean;
  }
}

/*
 * The one HTTP client. `withCredentials` sends the httpOnly session cookies.
 * Every call goes to the API gateway, which passes it to the service that owns it.
 */
/**
 * How long a call may take unless it says otherwise (`{ timeout }`, as a message to the assistant or a large upload does).
 * Longer than the gateway waits for a service (30 s), so that its answer arrives first.
 */
export const REQUEST_TIMEOUT_MS = 35_000;

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  withCredentials: true,
});

// Tell the server which session this tab is using (the admin area, or the account this tab signed in as), so several accounts can be signed in at once.
api.interceptors.request.use((config) => {
  const key = getSessionKey();
  if (key) config.headers.set("X-Session-Role", key);
  return config;
});

/** Network failures and server errors are shown here, once, for every call in the app. */
const notifyServerProblem = (error: AxiosError): void => {
  // A request the app cancelled (a page left, or a newer read replaced it) is not a server problem.
  if (axios.isCancel(error)) return;
  if (error.config?.quiet) return;
  if (!error.response) {
    notify.error(AUTH_MESSAGES.NETWORK);
  } else if (error.response.status >= 500) {
    const body = error.response.data as { message?: string } | undefined;
    // A 5xx with our message is a real server error. Without one, the proxy could not reach the service at all.
    notify.error(body?.message ?? AUTH_MESSAGES.NETWORK);
  } else {
    return;
  }
  markShown(error);
};

type RetriableRequest = InternalAxiosRequestConfig & { _retry?: boolean };

/** Calls that must never trigger a refresh: they are how a session starts or ends. */
const NO_REFRESH = new Set<string>([API_ROUTES.AUTH.LOGIN, API_ROUTES.AUTH.REGISTER, API_ROUTES.AUTH.LOGOUT, API_ROUTES.AUTH.REFRESH]);

// One refresh at a time: parallel 401s wait for the same call, because the refresh token rotates
// and a second parallel refresh would look like token theft.
let refreshing: Promise<void> | null = null;

const refreshSession = (): Promise<void> => {
  refreshing ??= api
    .post<ApiEnvelope<AuthResponseData> | undefined>(API_ROUTES.AUTH.REFRESH)
    .then((response) => {
      // The retry must name the account that was just renewed. With no name the server picks by cookie order,
      // which the renewal has changed, so it could look at a different account and answer 401.
      const user = response.data?.data?.user;
      if (user) rememberSessionAccount(user);
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
};

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    // A blocked account is signed out at once: no refresh, and the tab goes back to the login page.
    const blocked = error.response?.status === 403 && (error.response.data as { code?: string } | undefined)?.code === AUTH_MESSAGES.ACCOUNT_BLOCKED_CODE;
    if (blocked) {
      // Shown here for every case, including a login attempt (where no one is signed in yet).
      notify.error((error.response!.data as { message?: string }).message ?? AUTH_MESSAGES.GENERIC);
      if (store.getState().auth.user) store.dispatch(userLoggedOut());
      markShown(error);
      return Promise.reject(error);
    }

    const original = error.config as RetriableRequest | undefined;
    const retry = !!original && error.response?.status === 401 && !original._retry && !NO_REFRESH.has(original.url ?? "");
    if (!retry) {
      notifyServerProblem(error);
      return Promise.reject(error);
    }
    original!._retry = true;
    try {
      await refreshSession();
      return api(original!); // retry once with the fresh cookies
    } catch (refreshError) {
      // A server that is down or restarting has not ended the session, so the person stays signed in.
      if (!isServerUnavailable(refreshError)) {
        const key = getSessionKey();
        if (key && key !== "admin") forgetSessionAccount(key);
        store.dispatch(clearCredentials());
      }
      return Promise.reject(refreshError);
    }
  },
);

export default api;
