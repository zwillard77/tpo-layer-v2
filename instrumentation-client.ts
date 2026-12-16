/**
 * Error tracking in the broker's browser (Sentry). Runs before the app starts in the browser.
 * Off unless NEXT_PUBLIC_SENTRY_DSN is set. No personal data: collection of user info, cookies, headers and bodies is off and reports are scrubbed.
 */
import * as Sentry from "@sentry/nextjs";
import { scrubDeep } from "./lib/ops/scrub";
import { SENTRY_PRIVACY } from "./lib/ops/sentryPrivacy";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_APP_ENV ?? "local",
  dataCollection: SENTRY_PRIVACY, // collect nothing personal (see lib/ops/sentryPrivacy.ts)
  tracesSampleRate: 0.1,
  beforeSend: (event) => scrubDeep(event),
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
