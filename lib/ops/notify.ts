/**
 * Sends a business alert to Zach.
 *
 * Every alert goes to the server log and to Sentry as a "business alert" message. A Sentry alert rule then emails
 * Zach (set up once in Sentry, RUNBOOK.md → "One-time setup"). Using Sentry for both crashes and business alerts
 * keeps it to one service and one inbox. Swap or add channels (text message, Slack) here only.
 */
import * as Sentry from "@sentry/nextjs";
import type { BusinessAlert } from "./alerts";
import { appEnv } from "../config/env";
import { scrubText } from "./scrub";

export interface Notifier { send(alert: BusinessAlert): Promise<void> }

export const sentryNotifier: Notifier = {
  async send(a) {
    const env = appEnv();
    console.warn(`[business-alert] ${a.severity} ${a.kind} ${scrubText(a.title)}`);
    Sentry.captureMessage(`[${env}] ${scrubText(a.title)}`, {
      level: a.severity === "urgent" ? "error" : "warning",
      tags: { business_alert: a.kind, severity: a.severity, environment: env },
      fingerprint: ["business-alert", a.key],                       // one Sentry issue per problem, not one per check
      extra: { "What is happening": scrubText(a.message), "What to do": a.whatToDo, Loan: a.loanId ?? "" },
    });
  },
};
