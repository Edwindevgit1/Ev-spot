import { Toaster } from "react-hot-toast";

/**
 * Themed notifications for errors, successes and network problems. Colours come from the theme
 * CSS variables, so the toasts follow light and dark mode. Every toast is announced to screen readers.
 */
export default function AppToaster() {
  return (
    <Toaster
      position="top-center"
      gutter={8}
      toastOptions={{
        duration: 4500,
        style: {
          background: "var(--surface)",
          color: "var(--text-primary)",
          border: "1px solid var(--border-ui)",
          borderRadius: "calc(var(--radius) * 1.6)",
          boxShadow: "var(--shadow-elevated)",
          fontSize: "0.875rem",
          padding: "12px 14px",
          maxWidth: "24rem",
        },
        success: { iconTheme: { primary: "var(--status-available)", secondary: "var(--surface)" } },
        error: { iconTheme: { primary: "var(--status-offline)", secondary: "var(--surface)" } },
      }}
    />
  );
}
