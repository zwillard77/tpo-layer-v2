#!/usr/bin/env node
/**
 * SEND A FINISHED BRANCH TO STAGING:   npm run staging -- feature/<name>   (or fix/<name>)
 *
 * Merges the branch into the `staging` branch and pushes it. Vercel then rebuilds the staging site on its own
 * (a few minutes), and the "Checks" workflow runs every test again. Production is not touched.
 * Refuses if there are unsaved changes, if the branch's checks fail locally, or if there's no GitHub connection.
 */
import { spawnSync } from "node:child_process";

const branch = process.argv[2];
const shell = process.platform === "win32";
const git = (...a) => spawnSync("git", a, { encoding: "utf8", shell });
const run = (cmd, a) => spawnSync(cmd, a, { stdio: "inherit", shell }).status === 0;
const stop = (m) => { console.error(`✖ ${m}`); process.exit(1); };

if (!branch) stop("Say which branch: npm run staging -- feature/<name>");
if (!git("remote", "get-url", "origin").stdout.trim()) stop("This repo isn't connected to GitHub yet (RUNBOOK.md → \"One-time setup\").");
if (git("status", "--porcelain").stdout.trim()) stop("There are unsaved changes. Commit them first.");
if (git("rev-parse", "--verify", "-q", branch).status !== 0) stop(`There's no branch called ${branch}.`);

console.log(`▶ Running every check on ${branch} first…`);
if (!run("git", ["checkout", branch]) || !run("npm", ["test"])) stop(`Checks failed on ${branch}. Nothing was sent to staging.`);

console.log("▶ Merging into staging…");
run("git", ["fetch", "origin"]);
const hasStaging = git("rev-parse", "--verify", "-q", "origin/staging").status === 0;
if (!(hasStaging ? run("git", ["checkout", "-B", "staging", "origin/staging"]) : run("git", ["checkout", "-B", "staging", "main"]))) stop("Couldn't switch to staging.");
if (!run("git", ["merge", "--no-ff", branch, "-m", `Staging: ${branch}`])) stop("The branch doesn't merge cleanly into staging. A developer needs to resolve it (git merge --abort to undo).");
if (!run("git", ["push", "origin", "staging"])) stop("Couldn't push staging to GitHub.");
console.log(`✔ ${branch} is on its way to staging. Check it at ${process.env.STAGING_URL ?? "the staging address"} in a few minutes.`);
console.log("  When you're happy: GitHub → Actions → \"Release to production\".");
