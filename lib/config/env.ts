/**
 * Which environment the app is running in, and whether it is set up correctly for it.
 *
 *   local       a developer's computer (npm run sandbox)
 *   test        automated tests
 *   staging     the copy Zach checks before anything goes live (Vercel "staging" environment)
 *   production  the live site brokers use. Changes reach it only through the release button, with Zach's approval.
 *
 * APP_ENV is set by hand in each Vercel environment's settings. Everything here reads environment variables
 * only, so no secret ever sits in the code. checkEnv() is what the health page reports.
 */
export type AppEnv = "local" | "test" | "staging" | "production";
type Env = Record<string, string | undefined>;

export function appEnv(e: Env = process.env): AppEnv {
  const v = (e.APP_ENV ?? "").toLowerCase();
  if (v === "staging" || v === "production" || v === "local" || v === "test") return v;
  return e.NODE_ENV === "test" || e.VITEST ? "test" : "local";
}

export interface EnvProblem { level: "error" | "warning"; message: string; fix: string }
export interface EnvReport { env: AppEnv; sampleData: boolean; problems: EnvProblem[] }

/** Checks the settings for the environment and explains anything missing in plain English. */
export function checkEnv(e: Env = process.env): EnvReport {
  const env = appEnv(e);
  const hosted = env === "staging" || env === "production";
  const sampleData = (e.LOS_PROVIDER ?? "mock") === "mock" || (e.ENCOMPASS_CONNECTOR ?? "mock") === "mock";
  const problems: EnvProblem[] = [];

  if (hosted && !e.NEXT_PUBLIC_SENTRY_DSN)
    problems.push({ level: "error", message: "Error tracking is off, so crashes won't reach Zach.", fix: "Add NEXT_PUBLIC_SENTRY_DSN (from Sentry → Project settings → Client Keys) in Vercel for this environment." });
  if (env === "production" && !e.CRON_SECRET)
    problems.push({ level: "error", message: "The every-5-minutes background check (sync retries and business alerts) can't run safely.", fix: "Add CRON_SECRET (any long random text) in Vercel for Production." });
  if (env === "production" && sampleData)
    problems.push({ level: "warning", message: "Production is running on sample loans, not a real Encompass.", fix: "Expected until Zach approves a real Encompass connection. Nothing for brokers to do." });
  if (hosted && !e.TPO_DATABASE_URL)
    problems.push({ level: env === "production" ? "error" : "warning", message: "There's no permanent database yet, so loans, the audit log and alerts reset when the server restarts.",
      fix: "Expected in the sandbox. Before real brokers use production, connect a database (planned: Supabase) and set TPO_DATABASE_URL." });
  return { env, sampleData, problems };
}

/** A version label for the health page and error reports: the git commit Vercel built, or "local". */
export const appVersion = (e: Env = process.env) => (e.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7);
