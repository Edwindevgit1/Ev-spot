import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";
import { notify } from "../lib/notify";
import { AUTH_MESSAGES } from "../constants/messages";
import { API_ROUTES } from "../constants/apiRoutes";
import { clearCredentials } from "../redux/authSlice";
import { store } from "../redux/store";
import { markShown } from "../utils/apiError";
import { getSessionRole } from "../utils/sessionRole";

/*
 * The one HTTP client. `withCredentials` sends the httpOnly session cookies.
 * In dev, /api/auth/* is proxied to the monolithic server (vite.config.ts).
 */
const api = axios.create({
  baseURL: import.meta.env.VITE_BASE_URL || "/api",
  withCredentials: true,
});

// Tell the server which role's session this tab is using, so an admin, an owner and a driver can be signed in side by side.
api.interceptors.request.use((config) => {
  const role = getSessionRole();
  if (role) config.headers.set("X-Session-Role", role);
  return config;
});

/** Network failures and server errors are shown here, once, for every call in the app. */
const notifyServerProblem = (error: AxiosError): void => {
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
    .post(API_ROUTES.AUTH.REFRESH)
    .then(() => undefined)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
};

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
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
      store.dispatch(clearCredentials());
      return Promise.reject(refreshError);
    }
  },
);

export default api;
