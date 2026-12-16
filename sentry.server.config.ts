/**
 * Error tracking on the server (Sentry). Loaded by instrumentation.ts.
 * Off unless NEXT_PUBLIC_SENTRY_DSN is set, so the local sandbox and tests never send anything.
 * Personal data is never sent: collection of user info, cookies, headers and bodies is off and every report is scrubbed first.
 */
import * as Sentry from "@sentry/nextjs";
import { appEnv, appVersion } from "./lib/config/env";
import { scrubDeep } from "./lib/ops/scrub";
import { SENTRY_PRIVACY } from "./lib/ops/sentryPrivacy";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: appEnv(),
  release: appVersion(),
  dataCollection: SENTRY_PRIVACY, // collect nothing personal (see lib/ops/sentryPrivacy.ts)
  tracesSampleRate: 0.1, // samples 10% of requests for speed data; keeps within the free plan
  beforeSend: (event) => scrubDeep(event),
});
