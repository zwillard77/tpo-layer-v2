import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // pdfjs-dist (income tools) refers to Node-only packages it never uses in the browser
  turbopack: { resolveAlias: { canvas: "./lib/income/empty-module.js" } },
  // Lets the browser side know which environment it's in (for error reports).
  env: { NEXT_PUBLIC_APP_ENV: process.env.APP_ENV ?? "local" },
};

// Error tracking (Sentry). Source maps (readable crash reports) are uploaded only when SENTRY_AUTH_TOKEN is set in Vercel.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
});
