"use client";

import { GoogleOAuthProvider } from "@react-oauth/google";
import { Provider } from "react-redux";
import AppToaster from "../components/common/AppToaster";
import { GOOGLE_CLIENT_ID } from "../config/env";
import AuthInitializer from "../modules/auth/components/AuthInitializer";
import { useNotificationsSync } from "../modules/notification";
import { store } from "../redux/store";
import AppRoutes from "../routes/AppRoutes";
import { ThemeProvider } from "../theme/ThemeProvider";

function Shell() {
  useNotificationsSync();
  return <AppRoutes />;
}

/** The whole app, as it runs in the browser: its providers, then the route table (routes/AppRoutes.tsx). */
export default function AppRoot() {
  return (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID ?? ""}>
      <Provider store={store}>
        <ThemeProvider>
          <AuthInitializer>
            <Shell />
            <AppToaster />
          </AuthInitializer>
        </ThemeProvider>
      </Provider>
    </GoogleOAuthProvider>
  );
}
