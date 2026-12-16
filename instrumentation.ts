/**
 * Next.js calls this once when the server starts (see node_modules/next/dist/docs/.../instrumentation.md).
 * It turns on error tracking, and reports every server error to Sentry.
 */
import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./sentry.server.config");
  if (process.env.NEXT_RUNTIME === "edge") await import("./sentry.edge.config");
}

export const onRequestError = Sentry.captureRequestError;
