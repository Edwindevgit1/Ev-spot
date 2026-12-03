import { ThemeProvider } from "./theme/ThemeProvider";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import "./index.css";
import AppToaster from "./components/AppToaster";
import App from "./App.tsx";
import AuthInitializer from "./components/AuthInitializer";
import { store } from "./redux/store";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Provider store={store}>
      <ThemeProvider>
        <AuthInitializer>
          <App />
        <AppToaster />
        </AuthInitializer>
      </ThemeProvider>
    </Provider>
  </StrictMode>,
);
