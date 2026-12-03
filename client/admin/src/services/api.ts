import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";
import { notify } from "../lib/notify";
import { AUTH_MESSAGES } from "../constants/messages";
import { API_ROUTES } from "../constants/apiRoutes";
import { clearCredentials } from "../redux/authSlice";
import { store } from "../redux/store";
import { markShown } from "../utils/apiError";

/*
 * The one HTTP client. `withCredentials` sends the httpOnly session cookies.
 * In dev, /api/auth/* is proxied to server/auth-service (vite.config.ts); later it points at the API gateway.
 * The browser-side admin check is for UX only. Every admin API must enforce the role on the server.
 */
const api = axios.create({
  baseURL: import.meta.env.VITE_BASE_URL || "/api",
  withCredentials: true,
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
const NO_REFRESH = new Set<string>([API_ROUTES.AUTH.LOGIN, API_ROUTES.AUTH.LOGOUT, API_ROUTES.AUTH.REFRESH]);

// One refresh at a time: the refresh token rotates, so a second parallel refresh would look like theft.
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
    // Only a 401 (expired or missing session) is refreshed. A 403 means signed in as someone who is not an admin.
    const retry = !!original && error.response?.status === 401 && !original._retry && !NO_REFRESH.has(original.url ?? "");
    if (!retry) {
      notifyServerProblem(error);
      return Promise.reject(error);
    }
    original!._retry = true;
    try {
      await refreshSession();
      return api(original!);
    } catch (refreshError) {
      store.dispatch(clearCredentials());
      return Promise.reject(refreshError);
    }
  },
);

export default api;
