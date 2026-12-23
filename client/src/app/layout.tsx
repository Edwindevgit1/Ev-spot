import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "../index.css";
import { themeInitScript } from "../theme/themeScript";

export const metadata: Metadata = { title: "EV Spot", icons: { icon: { url: "/favicon.svg", type: "image/svg+xml" } } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, colorScheme: "light dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The script below sets the class before React looks at it.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <div id="root">{children}</div>
      </body>
    </html>
  );
}
