#!/usr/bin/env node
/**
 * ROLL BACK PRODUCTION:   npm run rollback
 *
 * Puts the previous working version of TPO Layer back live in seconds (Vercel Instant Rollback; nothing is rebuilt).
 * Then checks the live health page. Asks you to type ROLLBACK first (skip with --yes).
 *
 * Needs: VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_PROJECT_ID and PRODUCTION_URL in your environment
 * (RUNBOOK.md → "One-time setup"). Or use the "Roll back production" button in GitHub Actions instead.
 * Note: on Vercel's free Hobby plan only the single previous version can be restored; Pro can go further back.
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

const missing = ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID", "PRODUCTION_URL"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Can't roll back from this computer yet: missing ${missing.join(", ")}.`);
  console.error("Use GitHub → Actions → \"Roll back production\" instead, or see RUNBOOK.md → \"One-time setup\".");
  process.exit(1);
}

if (!process.argv.includes("--yes")) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question("This puts the PREVIOUS version of TPO Layer back live for every broker. Type ROLLBACK to continue: ");
  rl.close();
  if (answer.trim() !== "ROLLBACK") { console.log("Cancelled. Nothing changed."); process.exit(0); }
}

const shell = process.platform === "win32";
console.log("\n▶ Rolling back production to the previous version…");
const rb = spawnSync("npx", ["vercel", "rollback", "--yes", "--token", process.env.VERCEL_TOKEN], { stdio: "inherit", shell });
if (rb.status !== 0) {
  console.error("\n✖ The rollback did not go through. Production is unchanged. See RUNBOOK.md → \"Rollback didn't work\".");
  process.exit(1);
}
console.log("\n▶ Checking the live site…");
const h = spawnSync("node", ["scripts/health.mjs", "production", "--wait"], { stdio: "inherit", shell });
console.log(h.status === 0
  ? "\n✔ Rolled back and healthy. Next: fix the problem with /fix-bug, check it on staging, then release again."
  : "\n✖ Rolled back, but the health check still fails. Follow RUNBOOK.md → \"The site is down\".");
process.exit(h.status ?? 1);
