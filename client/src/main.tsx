import { ThemeProvider } from "./theme/ThemeProvider";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import "./index.css";
import AppToaster from "./components/AppToaster";
import App from "./App.tsx";
import AuthInitializer from "./components/AuthInitializer";
import { store } from "./redux/store";
import { GoogleOAuthProvider } from "@react-oauth/google";
import { GOOGLE_CLIENT_ID } from "./hooks/useGoogleSignIn";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID ?? ""}>
      <Provider store={store}>
        <ThemeProvider>
          <AuthInitializer>
            <App />
            <AppToaster />
          </AuthInitializer>
        </ThemeProvider>
      </Provider>
    </GoogleOAuthProvider>
  </StrictMode>,
);
