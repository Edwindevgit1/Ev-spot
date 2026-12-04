import { useGoogleLogin } from "@react-oauth/google";
import { notify } from "../lib/notify";
import { AUTH_MESSAGES } from "../constants/messages";

/** The OAuth client ID from VITE_GOOGLE_CLIENT_ID (client/.env). Empty when Google sign-in is not set up. */
export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || undefined;

/**
 * Opens Google's sign-in window. When Google approves, `onToken` gets an access token that the server checks.
 * `start()` is what the "Continue with Google" button calls.
 */
export const useGoogleSignIn = (onToken: (accessToken: string) => void | Promise<void>) => {
  const login = useGoogleLogin({
    flow: "implicit",
    onSuccess: (response) => void onToken(response.access_token),
    onError: () => notify.error(AUTH_MESSAGES.GOOGLE_FAILED),
    // The user closed the Google window: nothing to tell them.
    onNonOAuthError: () => {},
  });

  const start = () => {
    if (!GOOGLE_CLIENT_ID) {
      notify.error(AUTH_MESSAGES.GOOGLE_NOT_CONFIGURED);
      return;
    }
    login();
  };

  return { start };
};
