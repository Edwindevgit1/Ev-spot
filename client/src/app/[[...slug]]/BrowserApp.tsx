"use client";

import dynamic from "next/dynamic";

/** Loaded in the browser only: the app reads the address, the session and the theme from there from the first render on. */
export const BrowserApp = dynamic(() => import("../AppRoot"), { ssr: false });
