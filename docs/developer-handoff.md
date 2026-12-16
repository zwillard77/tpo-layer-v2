# Developer handoff: TPO Layer

For a developer taking over or helping in an emergency. Read this, then `CLAUDE.md` (rules), `RUNBOOK.md` (operations) and `docs/data-model.md` (design).

## What it is
A broker/correspondent portal (Wholesale and Non-Delegated) on top of ICE Encompass, replacing ICE TPO Connect. The product owner (Zach) is a mortgage-operations expert, not a developer: explain changes to him in plain English.

## Stack (all mainstream)
| Layer | Tool |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript (strict) |
| Tests | Vitest (unit + product-rule checks), Playwright (browser walk-throughs) |
| Hosting | Vercel: staging environment + production, Instant Rollback |
| CI/CD | GitHub Actions: `ci.yml`, `release-production.yml`, `rollback-production.yml` |
| Errors, uptime, alerts | Sentry (`@sentry/nextjs` v11) |
| Data (planned) | Supabase Postgres behind the `TpoStore` interface; in memory today |

Next.js 16 differs from older versions: check `node_modules/next/dist/docs/` before using an API you're unsure of.

## Run it
```
npm run sandbox        # install, run every check, start http://localhost:3000 on mocks
npm test               # unit tests + product-rule checks (checks/)
npm run test:e2e       # Playwright (first time: npx playwright install chromium)
npm run build
npm run health -- local|staging|production
```

## Map of the code
| Folder / file | What's there |
|---|---|
| `app/` | Screens and API routes. `app/pipeline/*` is the main broker UI; `app/api/health`, `app/api/ops/check` (cron), `app/api/ops/vitals` |
| `lib/domain/` | Business rules as pure functions (stages, TRID dates, conditions, 1003 schema and math, sections, sync status words) with tests |
| `lib/los/` | All loan data. `types.ts` is the loan contract; `store.ts` is the system of record; `sync.ts` is the two-way sync engine; `audit.ts` is the change log; `encompassFields.ts` maps Encompass field IDs (UNVERIFIED) and owners |
| `lib/los/connector/` | **The only door to Encompass.** `types.ts` is the contract; `mock.ts` is today's only connector |
| `lib/los/mockEncompassService.ts` | Pretend Encompass with file locks and an outage switch |
| `lib/ops/` | Operations: alert rules (`alerts.ts`), event recording, Sentry notifier, PII scrubbing, health report, Sentry privacy settings |
| `lib/config/env.ts` | Environment detection and settings checks |
| `lib/pricing`, `lib/fees`, `lib/compliance`, `lib/docs`, `lib/income` | Pricing engine, fees and SmartFees, compliance checks, DocMagic package rules, income calculator and redactor |
| `checks/` | Product-rule and safety checks (see the table in CLAUDE.md) |
| `e2e/` | Playwright broker walk-throughs |
| `scripts/` | `sandbox`, `health`, `rollback`, `to-staging` |
| `.claude/` | AI agent definitions and the `/build-feature` and `/fix-bug` workflows |

## Rules that matter most
1. Loan data only through `lib/los`; Encompass only through the connector; business rules pure in `lib/domain`.
2. Never weaken a test to pass. The `checks/` folder encodes product promises (e.g. a condition upload never submits).
3. Synthetic data only outside production (SBX- loan numbers, last-4 SSNs and accounts). No secrets in code. Error reports collect nothing personal (`lib/ops/sentryPrivacy.ts`).
4. Never force-release an Encompass file lock (the connector has no such method, by design).
5. Production changes only via the "Release to production" workflow, run by Zach.

## Secrets and settings
Only in Vercel (per environment) and GitHub Actions secrets. List in `RUNBOOK.md` → "One-time setup". Locally: `.env.local` (git-ignored).

## Known gaps / next work
- Persistent store (Supabase) for loans, audit, sync state, ops events: required before real use. `TpoStore` is the seam.
- Screens still save via `lib/los/browserMock.ts` (per-browser localStorage); move them onto the sync engine (`lib/los/runtime.ts`).
- Real connectors: ICE Encompass sandbox (`ENCOMPASS_CONNECTOR`), DocMagic; sign-in. Hook ops events (`recordDocMagicOrder`, `recordLogin`).
- Background work runs via Vercel Cron every 5 minutes (`vercel.json`); state is per-instance until the database exists.
