/** Error tracking for the few parts of the app that run on Vercel's edge network. Same settings as the server. */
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
  tracesSampleRate: 0.1,
  beforeSend: (event) => scrubDeep(event),
});
