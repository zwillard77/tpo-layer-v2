#!/usr/bin/env node
/**
 * One command to run TPO Layer locally against the mocks:  npm run sandbox
 *
 *  1. Installs packages if they're missing.
 *  2. Forces the mock Encompass and mock data (LOS_PROVIDER=mock, ENCOMPASS_CONNECTOR=mock), whatever else is set.
 *  3. Runs every test and product-rule check. Stops if any fail.
 *  4. Starts the app at http://localhost:3000
 *
 *  npm run sandbox:app   skips step 3 (just starts the app on the mocks).
 * Works on Mac, Windows and Linux. Nothing here talks to a real Encompass or DocMagic.
 */
import { spawnSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appOnly = process.argv.includes("--app-only");
const port = process.env.PORT ?? "3000";
const say = (m) => console.log(`\n▶ ${m}`);

const [major] = process.versions.node.split(".").map(Number);
if (major < 20) { console.error(`TPO Layer needs Node.js 20 or newer (you have ${process.versions.node}). Install it from nodejs.org.`); process.exit(1); }

// Mocks only, no matter what the shell or .env.local says.
const env = { ...process.env, LOS_PROVIDER: "mock", ENCOMPASS_CONNECTOR: "mock" };
const credentialVars = Object.keys(process.env).filter((k) => /^(ENCOMPASS|ICE|DOCMAGIC)_/i.test(k) && !["ENCOMPASS_CONNECTOR"].includes(k));
if (credentialVars.length) console.warn(`⚠ Ignoring ${credentialVars.join(", ")}: the sandbox only ever uses the mocks.`);

const run = (cmd, args) => spawnSync(cmd, args, { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" }).status ?? 1;

if (!existsSync(join(root, "node_modules"))) {
  say("Installing packages (first run only)…");
  if (run("npm", ["install"]) !== 0) process.exit(1);
}

if (!appOnly) {
  say("Running all tests and product-rule checks against the mocks…");
  if (run("npx", ["vitest", "run"]) !== 0) {
    console.error("\n✖ Some checks failed, so the app was not started. The failures are listed above.");
    process.exit(1);
  }
}

say(`Starting TPO Layer on the mocks: open http://localhost:${port}  (Ctrl+C to stop)`);
const app = spawn("npx", ["next", "dev", "--port", port], { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
app.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => app.kill(sig));
