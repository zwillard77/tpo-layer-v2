/**
 * RELIABILITY RULES: separate staging and production; production changes only with Zach's approval;
 * one-step rollback; error tracking and uptime; mainstream tools. These check the setup files themselves.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appEnv, checkEnv } from "../lib/config/env";
import { SENTRY_PRIVACY } from "../lib/ops/sentryPrivacy";

const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const pkg = JSON.parse(read("package.json"));

describe("environment settings", () => {
  it("knows which environment it is in", () => {
    expect(appEnv({ APP_ENV: "staging" })).toBe("staging");
    expect(appEnv({ APP_ENV: "Production" })).toBe("production");
    expect(appEnv({})).toBe("local");
  });
  it("production without error tracking, background checks or a database is flagged, in plain English", () => {
    const r = checkEnv({ APP_ENV: "production" });
    expect(r.problems.filter((p) => p.level === "error").map((p) => p.message)).toEqual([
      "Error tracking is off, so crashes won't reach Zach.",
      "The every-5-minutes background check (sync retries and business alerts) can't run safely.",
      "There's no permanent database yet, so loans, the audit log and alerts reset when the server restarts."]);
    expect(r.problems.every((p) => p.fix.length > 10)).toBe(true);
  });
  it("a fully set-up production has no errors (sample data is only a warning until the real Encompass is approved)", () => {
    const r = checkEnv({ APP_ENV: "production", NEXT_PUBLIC_SENTRY_DSN: "set", CRON_SECRET: "set", TPO_DATABASE_URL: "set" });
    expect(r.problems.filter((p) => p.level === "error")).toEqual([]);
    expect(r.sampleData).toBe(true);
  });
  it("the local sandbox needs nothing set up", () => {
    expect(checkEnv({}).problems).toEqual([]);
  });
});

describe("production changes only with Zach's approval", () => {
  const release = read(".github/workflows/release-production.yml");
  it("pushing to main does not deploy production by itself", () => {
    expect(JSON.parse(read("vercel.json")).git.deploymentEnabled.main).toBe(false);
  });
  it("Vercel builds it as a Next.js app (the preview's Vite setup once made it look for a 'dist' folder)", () => {
    expect(JSON.parse(read("vercel.json")).framework).toBe("nextjs");
  });
  it("the release button only runs for the named approver, after typing RELEASE", () => {
    expect(release).toMatch(/workflow_dispatch/);
    expect(release).toMatch(/if: github\.actor == vars\.RELEASE_APPROVER && inputs\.confirm == 'RELEASE'/);
  });
  it("releases exactly what was checked on staging, runs every check, and health-checks before and after going live", () => {
    expect(release).toMatch(/ref: staging/);
    expect(release).toMatch(/npm test/);
    expect(release).toMatch(/--skip-domain/);
    const order = ["Health check on the new version", "Make it live", "Health check on the live site"].map((s) => release.indexOf(s));
    expect(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1]))).toBe(true);
  });
  it("only one production change runs at a time", () => {
    expect(release).toMatch(/group: production/);
    expect(read(".github/workflows/rollback-production.yml")).toMatch(/group: production/);
  });
});

describe("rollback is one documented command", () => {
  it("npm run rollback exists and uses Vercel's instant rollback, then checks health", () => {
    expect(pkg.scripts.rollback).toBe("node scripts/rollback.mjs");
    const s = read("scripts/rollback.mjs");
    expect(s).toMatch(/"vercel", "rollback"/);
    expect(s).toMatch(/health\.mjs", "production"/);
  });
  it("the runbook documents it", () => {
    expect(read("RUNBOOK.md")).toMatch(/npm run rollback/);
  });
});

describe("error tracking and uptime", () => {
  it("Sentry reports server and browser errors", () => {
    expect(read("instrumentation.ts")).toMatch(/onRequestError = Sentry\.captureRequestError/);
    expect(read("instrumentation-client.ts")).toMatch(/Sentry\.init/);
    expect(existsSync(join(ROOT, "app/global-error.tsx"))).toBe(true);
  });
  it("error reports collect nothing personal and are scrubbed before they leave", () => {
    for (const f of ["instrumentation-client.ts", "sentry.server.config.ts", "sentry.edge.config.ts"]) {
      expect(read(f)).toMatch(/dataCollection: SENTRY_PRIVACY/);
      expect(read(f)).toMatch(/beforeSend: \(event\) => scrubDeep\(event\)/);
    }
    const off = (v: unknown): boolean => v === false || (Array.isArray(v) && v.length === 0) || (!!v && typeof v === "object" && Object.values(v).every(off));
    expect(Object.entries(SENTRY_PRIVACY).filter(([, v]) => !off(v))).toEqual([]);
  });
  it("there is a health page for the uptime monitor, and the background check is scheduled", () => {
    expect(existsSync(join(ROOT, "app/api/health/route.ts"))).toBe(true);
    expect(JSON.parse(read("vercel.json")).crons).toContainEqual({ path: "/api/ops/check", schedule: "*/5 * * * *" });
  });
});

describe("mainstream, documented tools", () => {
  it("uses only well-known tools a hired developer will recognize", () => {
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    for (const d of ["next", "react", "typescript", "vitest", "@playwright/test", "@sentry/nextjs", "vercel"]) expect(deps).toContain(d);
  });
  it("has the runbook and a developer handoff guide", () => {
    for (const f of ["RUNBOOK.md", "docs/developer-handoff.md"]) expect(existsSync(join(ROOT, f))).toBe(true);
  });
});
