/**
 * Business alerts in plain English. Pure rules: recent events in, alerts out. Nothing here sends anything
 * (that's notify.ts), so every rule is tested in checks/business-alerts.test.ts.
 *
 * The four alerts Zach asked for:
 *  1. Unsynced Encompass changes   a loan change has waited too long to reach Encompass (from the sync engine)
 *  2. Failed DocMagic orders       one failed order, and "DocMagic may be down" when several fail
 *  3. Failed logins                many failed sign-ins on one account, or across everyone
 *  4. Slow pages                   real users getting "poor" page speed by Google's Core Web Vitals ratings
 * App crashes are reported separately by Sentry (error tracking).
 *
 * Alerts never include borrower names or personal data: loan numbers and counts only.
 */
import type { SyncAlert } from "../los/sync";
import { scrubText } from "./scrub";

export type OpsEvent =
  | { type: "docmagic-order"; at: number; loanId: string; packageKind: string; ok: boolean; error?: string }
  | { type: "login"; at: number; user: string; ok: boolean }
  | { type: "page-speed"; at: number; page: string; metric: string; value: number; rating: "good" | "needs-improvement" | "poor" };

export type AlertKind = "unsynced-encompass" | "docmagic-order-failed" | "docmagic-failing" | "login-failures-account" | "login-failures-everyone" | "slow-page";
export interface BusinessAlert {
  key: string;        // same problem = same key, so it isn't sent over and over
  kind: AlertKind;
  severity: "urgent" | "warning";
  title: string;      // one line, like an email subject
  message: string;    // what is happening
  whatToDo: string;   // what Zach (or the team) should do
  loanId?: string;
}

/** Thresholds. Change them here; each one is explained in RUNBOOK.md. */
export const ALERT_RULES = {
  loginFailuresPerAccount: 5,   // failed sign-ins on one account…
  loginFailuresEveryone: 20,    // …or across all accounts…
  loginWindowMins: 15,          // …within this many minutes
  slowLoads: 3,                 // "poor" page loads of one page…
  slowWindowMins: 15,           // …within this many minutes
  docMagicFailures: 3,          // failed DocMagic orders…
  docMagicWindowMins: 60,       // …within this many minutes means DocMagic may be down
  repeatAfterMins: 60,          // the same alert is re-sent at most this often while it lasts
};
export type AlertRules = typeof ALERT_RULES;

const within = (e: OpsEvent, now: number, mins: number) => now - e.at <= mins * 60_000 && e.at <= now;

const PAGE_NAMES: Record<string, string> = { "/": "Pipeline", "/pricing": "Quick Pricer", "/admin/pricing": "Lender pricing settings", "/admin/partners": "Partner setup" };
export const pageName = (path: string) => PAGE_NAMES[path] ?? `the ${path} page`;
function speedWords(metric: string, value: number): string {
  const s = (ms: number) => `${(ms / 1000).toFixed(1)} seconds`;
  switch (metric) {
    case "LCP": return `took ${s(value)} to show its main content`;
    case "INP": return `took ${Math.round(value)} ms to respond to a click`;
    case "TTFB": return `waited ${s(value)} for the server to start answering`;
    case "FCP": return `took ${s(value)} to show anything`;
    case "CLS": return `jumped around while loading (layout shift ${value.toFixed(2)})`;
    default: return `scored poorly on ${metric}`;
  }
}
const maskUser = (u: string) => scrubText(u).replace(/^(.).*?(@|$)/, (_m, a, at) => `${a}***${at}`);

/** 1. Changes waiting too long to reach Encompass. */
export function unsyncedAlerts(waiting: SyncAlert[]): BusinessAlert[] {
  return waiting.map((w) => {
    const fileInUse = /file in use/i.test(w.badge.label), down = /unavailable/i.test(w.badge.label);
    return {
      key: `unsynced:${w.loanId}`, kind: "unsynced-encompass", severity: w.minutesWaiting >= 120 ? "urgent" : "warning", loanId: w.loanId,
      title: `Loan ${w.loanId}: changes not in Encompass for ${w.minutesWaiting} minutes`,
      message: `${w.badge.label}. ${scrubText(w.badge.detail)} The change is safe in TPO Layer; Encompass just doesn't have it yet.`,
      whatToDo: fileInUse ? "Ask whoever has the loan open in Encompass to close it. TPO Layer will send the change by itself within minutes. Never force the file closed."
        : down ? "Check ICE's Encompass status page. TPO Layer keeps retrying on its own. If Encompass is up but this continues, hand the alert to a developer."
        : "Encompass refused the change. A person needs to look at the loan; hand this alert to a developer if the reason isn't clear.",
    };
  });
}

/** 2. DocMagic orders that failed. */
export function docMagicAlerts(events: OpsEvent[], now: number, r: AlertRules = ALERT_RULES): BusinessAlert[] {
  const fails = events.filter((e): e is Extract<OpsEvent, { type: "docmagic-order" }> => e.type === "docmagic-order" && !e.ok && within(e, now, r.docMagicWindowMins));
  const out: BusinessAlert[] = fails.filter((e) => within(e, now, r.repeatAfterMins)).map((e) => ({
    key: `docmagic:${e.loanId}:${e.packageKind}`, kind: "docmagic-order-failed" as const, severity: /disclosure|CD/i.test(e.packageKind) ? "urgent" as const : "warning" as const, loanId: e.loanId,
    title: `DocMagic order failed: ${e.packageKind} for loan ${e.loanId}`,
    message: `DocMagic did not accept the ${e.packageKind} order${e.error ? ` ("${scrubText(e.error)}")` : ""}.`,
    whatToDo: "Retry from the loan's Doc packages screen. Disclosures run on TRID clocks, so don't let this sit. If it fails again, contact DocMagic support with the loan number.",
  }));
  if (fails.length >= r.docMagicFailures) out.unshift({
    key: "docmagic:failing", kind: "docmagic-failing", severity: "urgent",
    title: `DocMagic orders are failing (${fails.length} in the last ${r.docMagicWindowMins} minutes)`,
    message: `${fails.length} DocMagic orders failed across ${new Set(fails.map((f) => f.loanId)).size} loans. DocMagic may be down or rejecting our connection.`,
    whatToDo: "Check DocMagic's status. List loans with disclosures due today and plan another way to deliver them on time if this lasts. Hand the alert to a developer if DocMagic says it's fine.",
  });
  return out;
}

/** 3. Failed sign-ins. */
export function loginAlerts(events: OpsEvent[], now: number, r: AlertRules = ALERT_RULES): BusinessAlert[] {
  const fails = events.filter((e): e is Extract<OpsEvent, { type: "login" }> => e.type === "login" && !e.ok && within(e, now, r.loginWindowMins));
  const out: BusinessAlert[] = [];
  const byUser = new Map<string, number>();
  fails.forEach((f) => byUser.set(f.user.toLowerCase(), (byUser.get(f.user.toLowerCase()) ?? 0) + 1));
  for (const [user, n] of byUser) if (n >= r.loginFailuresPerAccount) out.push({
    key: `login:${user}`, kind: "login-failures-account", severity: "warning",
    title: `${n} failed sign-ins on account ${maskUser(user)} in ${r.loginWindowMins} minutes`,
    message: `Someone tried and failed to sign in to ${maskUser(user)} ${n} times.`,
    whatToDo: "Contact the account owner. If it wasn't them, lock the account and reset the password. If it was, help them reset it.",
  });
  if (fails.length >= r.loginFailuresEveryone) out.unshift({
    key: "login:everyone", kind: "login-failures-everyone", severity: "urgent",
    title: `${fails.length} failed sign-ins across ${byUser.size} accounts in ${r.loginWindowMins} minutes`,
    message: "That's far more than normal and may be someone guessing passwords.",
    whatToDo: "Hand this to a developer now. They can turn on stricter sign-in limits. Tell partners to expect password reset emails only from the lender.",
  });
  return out;
}

/** 4. Slow pages, by Google's "poor" Core Web Vitals rating, from real users' browsers. */
export function slowPageAlerts(events: OpsEvent[], now: number, r: AlertRules = ALERT_RULES): BusinessAlert[] {
  const poor = events.filter((e): e is Extract<OpsEvent, { type: "page-speed" }> => e.type === "page-speed" && e.rating === "poor" && within(e, now, r.slowWindowMins));
  const byPage = new Map<string, typeof poor>();
  poor.forEach((p) => byPage.set(p.page, [...(byPage.get(p.page) ?? []), p]));
  return [...byPage].filter(([, list]) => list.length >= r.slowLoads).map(([page, list]) => {
    const worst = list.reduce((a, b) => (b.value > a.value ? b : a));
    return {
      key: `slow:${page}`, kind: "slow-page", severity: "warning",
      title: `The ${pageName(page)} page is slow (${list.length} slow loads in ${r.slowWindowMins} minutes)`,
      message: `Brokers are waiting. The worst one ${speedWords(worst.metric, worst.value)}.`,
      whatToDo: "Check the health page and Encompass's status. If both look fine and it continues for an hour, hand the alert to a developer.",
    };
  });
}

/** All alerts right now. */
export function evaluateAlerts(events: OpsEvent[], waiting: SyncAlert[], now: number, r: AlertRules = ALERT_RULES): BusinessAlert[] {
  return [...unsyncedAlerts(waiting), ...docMagicAlerts(events, now, r), ...loginAlerts(events, now, r), ...slowPageAlerts(events, now, r)];
}

/** Which alerts to actually send: new ones, or ones last sent long enough ago. */
export function dueToSend(alerts: BusinessAlert[], lastSent: Record<string, number>, now: number, r: AlertRules = ALERT_RULES): BusinessAlert[] {
  return alerts.filter((a) => lastSent[a.key] === undefined || now - lastSent[a.key] >= r.repeatAfterMins * 60_000);
}
