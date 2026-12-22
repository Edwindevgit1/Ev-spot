import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  // Answers here are about one person's account. Nothing may keep a copy.
  { key: "Cache-Control", value: "no-store" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The live stream must reach the browser as it is written; compressing would hold it back. The gateway compresses the rest.
  compress: false,
  // This folder is a project of its own, whatever lock files the folders above it hold.
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  // The Docker image sets this: a build that carries only the files it needs to run.
  ...(process.env.BUILD_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
};

export default nextConfig;
