/**
 * Where the app records things worth watching (DocMagic orders, sign-ins, page speed) and remembers which alerts it sent.
 *
 * Today this lives in the server's memory, so it resets when the server restarts. It moves to the permanent
 * database with everything else (see RUNBOOK.md → "Known limits").
 *
 * Hooks for features not built yet: the DocMagic connector must call recordDocMagicOrder() after every
 * order, and sign-in must call recordLogin() after every attempt. Both are listed in RUNBOOK.md.
 */
import type { OpsEvent } from "./alerts";

const MAX = 5000;
const events: OpsEvent[] = [];
const lastSent: Record<string, number> = {};
let lastCheckAt: number | null = null;

export function recordEvent(e: OpsEvent) {
  events.push(e);
  if (events.length > MAX) events.splice(0, events.length - MAX);
}
export const recordDocMagicOrder = (o: { loanId: string; packageKind: string; ok: boolean; error?: string }, at = Date.now()) => recordEvent({ type: "docmagic-order", at, ...o });
/** Never pass a password here. `user` is the sign-in name the person typed. */
export const recordLogin = (o: { user: string; ok: boolean }, at = Date.now()) => recordEvent({ type: "login", at, ...o });
export const recordPageSpeed = (o: { page: string; metric: string; value: number; rating: "good" | "needs-improvement" | "poor" }, at = Date.now()) =>
  recordEvent({ type: "page-speed", at, ...o });

export const recentEvents = () => [...events];
export const sentLog = () => ({ ...lastSent });
export const markSent = (key: string, at: number) => { lastSent[key] = at; };
export const markChecked = (at: number) => { lastCheckAt = at; };
export const lastChecked = () => lastCheckAt;
