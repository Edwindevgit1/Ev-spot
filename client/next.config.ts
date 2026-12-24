import type { NextConfig } from "next";

/** The Docker image sets this: a build that carries only the files it needs to run. */
const standalone = process.env.BUILD_STANDALONE === "1";

/**
 * Where this server passes /api on to, so the browser sees one address and the httpOnly session cookies just work. Read on
 * the server only, when the app is built (`next build`) or the development server starts. A deployment does the same one step earlier, in the proxy in front (deploy/), so its image has none.
 */
const gateway = process.env.API_GATEWAY_URL || (standalone ? undefined : "http://localhost:4000");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // No floating Next.js badge over the app in development. Errors are still shown.
  devIndicators: false,
  // This folder is a project of its own, whatever lock files the folders above it hold.
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  ...(standalone ? { output: "standalone" as const } : {}),
  // The end-to-end tests build next to your own dev server, so they keep their output apart from it.
  ...(process.env.EVSPOT_NEXT_DIST_DIR ? { distDir: process.env.EVSPOT_NEXT_DIST_DIR } : {}),
  // These two had a VITE_ name before the app moved to Next.js. A .env that still uses it keeps working.
  env: {
    NEXT_PUBLIC_GOOGLE_CLIENT_ID: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? process.env.VITE_GOOGLE_CLIENT_ID ?? "",
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? process.env.VITE_GOOGLE_MAPS_API_KEY ?? "",
  },
  rewrites: async () => (gateway ? [{ source: "/api/:path*", destination: `${gateway.replace(/\/+$/, "")}/api/:path*` }] : []),
  // Longer than the gateway waits for the assistant (AGENT_TIMEOUT_MS), so the gateway is the one to give up.
  experimental: { proxyTimeout: 140_000 },
};

export default nextConfig;
