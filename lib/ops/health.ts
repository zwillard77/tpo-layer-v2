/**
 * The health report behind /api/health: one list of plain-English checks.
 * The uptime monitor (Sentry) reads it every minute; `npm run health -- production` prints it.
 * Counts only: no loan numbers, names or other personal data.
 */
import { appVersion, checkEnv, type AppEnv } from "../config/env";
import type { SyncEngine } from "../los/sync";

export interface HealthCheck { name: string; ok: boolean; level?: "error" | "warning"; detail: string; fix?: string }
export interface HealthReport { status: "ok" | "degraded" | "down"; environment: AppEnv; version: string; checkedAt: string; checks: HealthCheck[] }

export async function healthReport(engine: SyncEngine, opts: { lastCheck: number | null; now: number; env?: Record<string, string | undefined> }): Promise<HealthReport> {
  const env = checkEnv(opts.env);
  const checks: HealthCheck[] = [{ name: "App", ok: true, detail: "Running and answering." }];

  let loans = 0;
  try { loans = (await engine.listLoans()).length; checks.push({ name: "Loan data", ok: true, detail: `${loans} loans readable${env.sampleData ? " (sample data)" : ""}.` }); }
  catch { checks.push({ name: "Loan data", ok: false, level: "error", detail: "Loans can't be read.", fix: "Hand to a developer: the TPO store isn't answering." }); }

  try { await engine.pull(); checks.push({ name: "Encompass connection", ok: true, detail: "Answering." }); }
  catch (e) { checks.push({ name: "Encompass connection", ok: false, level: "warning", detail: `Not answering (${e instanceof Error ? e.name : "error"}). Broker changes are kept and will sync when it's back.`, fix: "Check ICE's Encompass status page." }); }

  const waiting = engine.alerts();
  checks.push(waiting.length
    ? { name: "Changes waiting for Encompass", ok: false, level: "warning", detail: `${waiting.length} loan(s) have changes waiting longer than the alert time.`, fix: "See the business alert emails for which loans and why." }
    : { name: "Changes waiting for Encompass", ok: true, detail: "None waiting too long." });

  if (env.env === "production" || env.env === "staging") {
    const mins = opts.lastCheck === null ? null : Math.round((opts.now - opts.lastCheck) / 60_000);
    const late = mins === null || mins > 15;
    checks.push({ name: "Background check (every 5 minutes)", ok: !late, level: late ? "warning" : undefined,
      detail: mins === null ? "Hasn't run since the server started." : `Last ran ${mins} minute(s) ago.`,
      fix: late ? "In Vercel → Project → Cron Jobs, check /api/ops/check is enabled (needs the Pro plan for every 5 minutes)." : undefined });
  }
  for (const p of env.problems) checks.push({ name: "Settings", ok: false, level: p.level, detail: p.message, fix: p.fix });

  const status = checks.some((c) => !c.ok && c.level === "error" && c.name === "Loan data") ? "down" : checks.some((c) => !c.ok) ? "degraded" : "ok";
  return { status, environment: env.env, version: appVersion(opts.env), checkedAt: new Date(opts.now).toISOString(), checks };
}
