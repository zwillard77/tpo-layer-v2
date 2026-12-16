/**
 * What error tracking (Sentry v11) may collect: nothing personal.
 * Sentry v11 collects user info, cookies, headers, request bodies, query strings and local variables by default.
 * Loan screens carry borrower data, so every one of those is switched off here and used by all three Sentry setups.
 * Crash reports still show which page and which line of code failed, which is what a developer needs.
 */
import type { BrowserOptions } from "@sentry/nextjs";

export const SENTRY_PRIVACY: NonNullable<BrowserOptions["dataCollection"]> = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  stackFrameVariables: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
};
