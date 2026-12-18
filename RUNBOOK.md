# TPO Layer runbook

Plain-language instructions for keeping TPO Layer running. You don't need to read code to use this.
Commands go in a terminal opened in the project folder (on a Mac: Terminal; on Windows: PowerShell).

---

## If something is wrong right now

1. **Check health:** `npm run health -- production` (or open `<production address>/api/health` in a browser).
2. **If brokers can't work and it started after a release, roll back:** GitHub → **Actions** → **Roll back production** → **Run workflow** → type `ROLLBACK` → **Run**. Or, from a computer that's set up: `npm run rollback`. It takes seconds.
3. **Then fix it properly:** in Claude Code, `/fix-bug <what happened>`.
4. **If you need a developer:** see "Emergency: what to hand a developer" below.

---

## Addresses

Set up 2026-12-17.

| What | Address |
|---|---|
| Production (brokers use this) | https://tpo-layer-v2.vercel.app (`PRODUCTION_URL`) |
| Staging (you check changes here first) | https://tpo-layer-v2-staging.vercel.app (`STAGING_URL`) |
| Health page | add `/api/health` to either address |
| Code and release buttons | GitHub → `zwillard77/tpo-layer-v2` → **Actions** |
| Hosting | vercel.com → team TPO → project `tpo-layer-v2` |
| Error tracking, uptime, alert emails | sentry.io → project `tpo-layer` |

---

## How a change reaches brokers

```
feature or fix branch  ──►  staging  ──►  you check it  ──►  Release button  ──►  production
 (checks run on every step)               (your approval)     (checks again, health
                                                               check, then goes live)
```

- **Staging** is a full copy of the site on sample data. Every change lands there first (`npm run staging -- <branch>`, which the agents run for you).
- **Production changes only when you press "Release to production."** Nothing else can change it: pushing code doesn't, and the button only works for you.
- The release button: runs every check → builds → uploads the new version without making it live → checks its health → makes it live → checks the live site. If any step fails, production stays exactly as it was.

### Release to production
GitHub → **Actions** → **Release to production** → **Run workflow** → type `RELEASE`, add a short note (e.g. "Fix: Submit button on resubmits") → **Run**. About 10 minutes. A green check means it's live. A red X means production was not changed; open it to see which step failed.

---

## Is it healthy?

Run `npm run health -- production` (or `staging`). You'll see one line per check:

| Line | Good looks like | If not |
|---|---|---|
| **App** | Running and answering | If the command says DOWN, the site isn't answering. See "The site is down." |
| **Loan data** | N loans readable | Brokers can't see loans. Roll back if it started after a release; otherwise call a developer. |
| **Encompass connection** | Answering | Encompass (ICE) isn't answering. Brokers keep working; changes wait and sync later. Check ICE's status page. |
| **Changes waiting for Encompass** | None waiting too long | Some loans' changes haven't reached Encompass. Your alert emails name them. |
| **Background check** | Last ran a few minutes ago | The every-5-minutes job isn't running, so retries and alerts stop. In Vercel → Project → **Cron Jobs**, make sure `/api/ops/check` is on. |
| **Settings** | (no lines) | A setting is missing. The line says which one and how to add it. |

✔ = fine, ▲ = warning (works, needs attention), ✖ = problem.
**Sentry** (sentry.io) also shows crashes and the uptime chart.

---

## What each alert means

All alerts arrive by email from Sentry. Each email has a title, **What is happening** and **What to do**. The same problem is emailed at most once an hour while it lasts.

| Alert (email title starts with…) | What it means | What to do |
|---|---|---|
| **New issue / error** (from Sentry) | The app crashed for someone. Sentry shows which page and how many people. | If many brokers are affected right after a release: roll back. Otherwise: `/fix-bug` with the Sentry link. |
| **Uptime: production is down** (from Sentry) | The health page didn't answer for a few minutes. Brokers can't use the site. | Follow "The site is down." |
| **Loan SBX-…: changes not in Encompass for N minutes** | A broker's or processor's change is saved in TPO Layer but Encompass hasn't accepted it yet. Usually someone has the loan open in Encompass. | Ask whoever has the loan open in Encompass to close it; the change then goes through within minutes. **Never force the file closed.** If Encompass is down, wait; it retries by itself. Urgent after 2 hours. |
| **DocMagic order failed: … for loan …** | One disclosure or closing package order didn't go through. Disclosures run on TRID clocks. | Retry from the loan's **Doc packages** screen. If it fails again, contact DocMagic support with the loan number. |
| **DocMagic orders are failing (N in the last 60 minutes)** | Several orders failed; DocMagic may be down. | Check DocMagic's status. List loans with disclosures due today and plan another way to deliver them on time. |
| **N failed sign-ins on account …** | Someone typed the wrong password 5+ times in 15 minutes on one account. | Contact the account owner. If it wasn't them, lock the account and reset the password. |
| **N failed sign-ins across N accounts** | 20+ failed sign-ins in 15 minutes across everyone; possibly someone guessing passwords. | Hand to a developer now. |
| **The Pipeline page is slow** (or another page) | Real brokers are waiting too long: 3+ "poor" loads in 15 minutes by Google's page-speed ratings. | Check health and Encompass status. If both are fine and it lasts an hour, hand to a developer. |

The thresholds (5 sign-ins, 30 minutes unsynced, and so on) are settings a developer can change in one place: `lib/ops/alerts.ts` and `lib/los/sync.ts`.

---

## Roll back

**When:** something broke right after a release and brokers are affected. Roll back first, investigate after.

**How (either one):**
- GitHub → **Actions** → **Roll back production** → **Run workflow** → type `ROLLBACK` (and why) → **Run**.
- From a set-up computer: `npm run rollback` (it asks you to type `ROLLBACK`).

**What happens:** within seconds production goes back to the version before the last release. Nothing is rebuilt and no data is deleted. Then it checks the live site's health.

**Afterwards:**
- Production stays on the older version until the next **Release to production**. Pushing code won't change it.
- Fix the problem with `/fix-bug`, check it on staging, then release.
- On Vercel's free Hobby plan only the single previous version can be restored. On Pro you can go further back: Vercel → Project → Deployments → pick a version → **Instant Rollback**.

**Rollback didn't work?** If the GitHub run is red, open it and read the failed step. Production is unchanged. Do the same from Vercel's website instead: Project → the Production Deployment box → **Instant Rollback**. If that fails too, call a developer.

### The site is down
1. `npm run health -- production`. If it says DOWN, check vercel.com/status and the Vercel project's Deployments page.
2. If it started right after a release: **roll back**.
3. If Vercel itself is down: wait; nothing to do on our side.
4. Otherwise: emergency developer handoff (below).

---

## Fixing a bug

In Claude Code: `/fix-bug <what happened, on which loan or screen, what should have happened>`.
The agents: reproduce it as a failing test → fix it → run every test → compliance check → put it on **staging** and send you steps to click through. **You approve on staging.** Then you press **Release to production**.

---

## "Locked – underwriter has this file open"

When an underwriter opens (claims) a loan in Encompass, TPO Layer locks that loan completely. Brokers and processors can view it but change nothing, and they're told who has it. This is on purpose.

It opens back up only when **both** have happened: the underwriter has closed the file in Encompass **and** a new condition sheet has been issued. After that it unlocks within about 5 minutes. While the underwriter has closed the file but hasn't issued the sheet, brokers see "underwriting is finishing its review."

If a broker says a loan has been locked for hours, ask underwriting whether the file is still open or the condition sheet hasn't been issued. Never force the file closed in Encompass.

---

## Audit log

Every change to every loan is recorded: who (name and role, or the Encompass user), what (field by field, before and after), and when. It includes changes made in Encompass that synced in. Entries can't be edited or deleted. A developer can pull a loan's history for you. A screen for it is planned.

---

## Emergency: what to hand a developer

Give them all of this:

1. **This file**, `docs/developer-handoff.md` (how the code is organized), `CLAUDE.md` (the rules) and `docs/data-model.md`.
2. **Access** (invite them; never share your password):
   - GitHub repo `zwillard77/tpo-layer-v2`: Write access.
   - Vercel project: Member.
   - Sentry project: Member (needs a paid Sentry plan for a second user; or forward them the error emails).
3. **What's wrong:** the alert email or Sentry link, when it started, which loans or screens, and the health output (`npm run health -- production`, copy the text).
4. **What changed recently:** GitHub → Actions → the latest **Release to production** runs (each has a note), plus any rollback.
5. **Secrets:** they live only in Vercel and GitHub settings. Add the developer to those accounts; don't paste keys into email or chat.
6. **The rules they must keep:** fake data in staging; never force-release an Encompass file lock; production changes only through the release button with your approval.

---

## One-time setup (with a helper or developer, about 1–2 hours)

Done 2026-12-17: GitHub repo with `main` and `staging`, its Actions secrets and variables; Vercel Pro project `tpo-layer-v2` with a staging environment, both addresses, and the settings below. Still to do: Sentry (item 3). Each item needs an account in your name.

**1. GitHub (free)**
- Create the empty private repo `zwillard77/tpo-layer-v2` and push this code to it (a `main` and a `staging` branch).
- Settings → Secrets and variables → Actions:
  - **Variables:** `RELEASE_APPROVER` = your GitHub username, `PRODUCTION_URL`, `STAGING_URL`.
  - **Secrets:** `VERCEL_TOKEN` (Vercel → Account → Tokens), `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` (Vercel project settings), `VERCEL_AUTOMATION_BYPASS_SECRET` (Vercel → Project → Deployment Protection → Protection Bypass for Automation).

**2. Vercel (hosting)**
- **Plan:** Hobby is free but only for personal, non-commercial use, and it runs scheduled jobs only once a day. A broker portal needs **Pro** (paid). **This needs your approval.**
- Import the GitHub repo as project `tpo-layer-v2`.
- **Staging:** on Pro, Settings → Environments → create **staging** tracking the `staging` branch, with its own address (e.g. `staging.<your domain>`). On Hobby: give the `staging` branch a domain under Settings → Domains.
- **Settings for each environment:**

| Setting | Staging | Production |
|---|---|---|
| `APP_ENV` | `staging` | `production` |
| `NEXT_PUBLIC_SENTRY_DSN` | from Sentry | from Sentry |
| `CRON_SECRET` | any long random text | a different long random text |
| `LOS_PROVIDER`, `ENCOMPASS_CONNECTOR` | `mock` | `mock` (until you approve a real Encompass connection) |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | optional: readable crash reports | same |

- Production is not deployed by pushing to `main` (`vercel.json` turns that off). It only changes through the release button.

**3. Sentry (error tracking, uptime and alert emails; free Developer plan, 1 user)**
- Create project `tpo-layer` (platform: Next.js). Copy its DSN into Vercel as `NEXT_PUBLIC_SENTRY_DSN`.
- **Alerts → Create rule:**
  1. "A new issue is created" in production → email you. (Crashes.)
  2. "An event's tags match `business_alert` is set" → email you. (The business alerts.)
- **Uptime monitor** (the free plan includes one): URL `<production address>/api/health`, every 1 minute → email you when down.

**4. Your computer (only needed to roll back from the command line)**
Install Node.js 20+ from nodejs.org. In the project folder, create `.env.local` (never shared or committed) with `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `PRODUCTION_URL`, `STAGING_URL`.

---

## Known limits (before real brokers use production)

- **No permanent database yet.** Loans, the audit log, alert history and sync queues live in server memory and reset on restart. A database (planned: Supabase) must be connected first. The health page flags this as a production problem until it's done.
- **The screens don't use the new sync engine yet.** They still save in the tester's browser. Connecting them is a feature for `/build-feature`.
- **DocMagic and sign-in alerts are ready but not connected:** the real DocMagic connection and sign-in aren't built yet. When they are, they must call `recordDocMagicOrder` and `recordLogin` (in `lib/ops/events.ts`).
- **Production runs on sample loans** until you approve a real Encompass connection.
