#!/usr/bin/env node
/**
 * Is TPO Layer healthy?   npm run health -- production   (or: staging, local, or a full web address)
 *
 * Reads the app's /api/health page and explains the answer in plain English.
 * Exit code 0 = healthy or warnings only, 1 = down or broken (so automation can stop on it).
 * --wait  keeps trying for up to 2 minutes (used right after a release or rollback).
 * Web addresses for staging and production come from STAGING_URL and PRODUCTION_URL.
 */
const args = process.argv.slice(2);
const wait = args.includes("--wait");
const target = args.find((a) => !a.startsWith("--")) ?? "local";
const named = { local: "http://localhost:3000", staging: process.env.STAGING_URL, production: process.env.PRODUCTION_URL };
let base = named[target] ?? target;
if (!base) {
  console.error(`I don't know the ${target} web address yet. Set ${target.toUpperCase()}_URL (see RUNBOOK.md, "Addresses").`);
  process.exit(1);
}
if (!/^https?:\/\//.test(base)) base = `https://${base}`;
const url = new URL("/api/health", base).toString();
// Vercel can password-protect non-live versions; this header lets the automated check through.
const headers = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ? { "x-vercel-protection-bypass": process.env.VERCEL_AUTOMATION_BYPASS_SECRET } : {};

async function once() {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    const body = await res.json().catch(() => null);
    return { ok: res.ok && body?.status !== "down", status: res.status, body };
  } catch (e) {
    return { ok: false, status: 0, body: null, error: e instanceof Error ? e.message : String(e) };
  }
}

let r = await once();
for (let i = 0; wait && !r.ok && i < 12; i++) { await new Promise((s) => setTimeout(s, 10_000)); r = await once(); }

if (!r.body) {
  console.log(`✖ DOWN: ${url} did not answer${r.error ? ` (${r.error})` : ` (HTTP ${r.status})`}.`);
  console.log("  What to do: see RUNBOOK.md → \"The site is down\".");
  process.exit(1);
}
const b = r.body;
const icon = b.status === "ok" ? "✔" : b.status === "degraded" ? "▲" : "✖";
console.log(`${icon} ${String(b.status).toUpperCase()} · ${b.environment} · version ${b.version} · checked ${b.checkedAt}`);
for (const c of b.checks ?? []) console.log(`  ${c.ok ? "✔" : c.level === "warning" ? "▲" : "✖"} ${c.name}: ${c.detail}${c.fix ? `\n      Fix: ${c.fix}` : ""}`);
process.exit(r.ok ? 0 : 1);
