# TPO Layer: rulebook for every agent

Read this whole file before doing any work. If anything you are asked to do conflicts with a rule here, stop and say so.

@AGENTS.md

## What this is
A partner portal for **Wholesale** and **Non-Delegated Correspondent** partners that sits on top of ICE Encompass. It is meant to replace ICE TPO Connect and to match or beat UWM's broker experience. This repo is a **sandbox**: synthetic loans, mock services, no real systems.

Zach is the product owner. He is an expert in wholesale mortgage operations, not a programmer, and **can't read code**. Explain every decision and every change in plain English, using mortgage terms he already knows (conditions, pipeline, ICD, lock desk) instead of programming terms. Anything he must do (approve, click through, release, roll back) gets numbered steps. Operations live in `RUNBOOK.md`; keep it true whenever you change how something works.

## Product rules (never change these without Zach's written approval)
1. **Conditions: upload never submits.** Uploading a document to a condition only attaches it (status "Uploaded"). A separate **Submit** button sends uploaded conditions to underwriting. Partial submits (only some conditions uploaded) and resubmits (after a rejection) are allowed.
2. **The 1003 is complete.** The 1003 screens include every field on the current Fannie Mae URLA (Form 1003 / Freddie Mac Form 65, Effective 1/2021). The reviewable checklist is `checks/urla-fields.csv`; the screens and completeness checks come from `lib/domain/urlaSchema.ts`.
3. **The TPO layer is the system of record, with two-way sync to Encompass.** Every change is saved in the TPO layer's own store first (`lib/los/store.ts`), then sent to Encompass by API. Changes made in Encompass come back by API and are merged into the TPO layer. When a field changed on both sides, the field's owner wins (`lib/los/encompassFields.ts`) and the conflict is logged. Design: `docs/data-model.md`.
4. **Income Calculator screen.** The income calculator and the PII redactor live together on the Income Calculator screen (redact the income docs, then calculate and export the MGIC worksheet).
5. **Documents through DocMagic.** Disclosure and closing packages run through a layer on top of DocMagic (sandbox: a stand-in). Which packages the broker draws and which the lender draws is a **per-partner setting**.
6. **Encompass file locks.** Encompass lets one user lock a loan file. When Encompass refuses a write because the file is locked, the sync must: keep the change in the TPO layer and queue it; retry automatically on a schedule; show the broker "Waiting to sync – file in use" (never "saved" or "synced" until Encompass accepts it); raise an alert if a change stays unsynced past a set time; show who has the file open when the API says; and **never force-release or unlock an Encompass lock**.
7. **Section-level editing.** Inside the TPO layer, a person edits one section of a loan at a time (each 1003 section, Conditions, Pricing and lock, Fees, ...). A broker and a processor can work on different sections of the same loan at once; a second person can't change a section someone else is active in, and is told who has it. A hold ends when its holder leaves or after a set idle time. Chat and condition messages need no hold.
8. **Underwriter lockout.** When an underwriter has the loan file open (claimed) in Encompass, the file is **completely locked in the TPO layer**: no change of any kind (1003, conditions, uploads, submits, pricing, fees, documents) is accepted, by anyone. **Exception (Zach, 2026-12-16): the loan chat and condition messages stay open**: they are conversation, not changes to the loan file. Changes are refused, not queued, and the broker is told who has it. Viewing still works. It opens back up only when **both** are true: the underwriter has exited the file in Encompass, **and** a new condition sheet has been issued since they claimed it (an older sheet doesn't count). If Encompass stops answering, the lockout stays on. Locks held by anyone else follow rule 6 (changes wait). Underwriter's work in Encompass keeps flowing into the TPO layer.

## Safety rules (no exceptions)
- **Fake borrower data only.** Never use real PII: real names tied to loans, SSNs, dates of birth, addresses, account numbers or loan numbers. Synthetic loan numbers start with `SBX-`. The sandbox keeps only the last 4 digits of an SSN or account number.
- **Never connect to a production Encompass or DocMagic environment.** Use the mocks, or a vendor *sandbox* only with Zach's approval. `LOS_PROVIDER` must be `mock` unless Zach approves otherwise.
- **Never commit secrets or API keys.** Secrets live only in environment variables (`.env.local`, which git ignores). Never paste them into code, tests, logs or chat.
- **Production changes only through the "Release to production" button, run by Zach.** Agents may send a finished, fully checked branch to **staging** (`npm run staging -- <branch>`), never to production. Never run the release or rollback yourself unless Zach says so in the conversation.
- Never merge to `main`, delete branches or data, add a paid service, change a database table already in use, or do anything that can't be undone, without asking Zach first.

## Reliability rules
- **Environments:** local (sandbox), staging, production; `lib/config/env.ts` knows which is which (`APP_ENV`). Staging uses sample data. Details and setup: `RUNBOOK.md`.
- **Rollback** is one step: `npm run rollback` or the "Roll back production" button. Never break it, and keep `RUNBOOK.md` → "Roll back" accurate.
- **Audit log:** every change to a loan goes through the sync engine, which records who, what (field by field) and when (`lib/los/audit.ts`). Never add a way to edit or delete audit entries.
- **Alerts and error tracking:** business alerts are pure rules in `lib/ops/alerts.ts` and must say what's happening and what to do in plain English. Errors go to Sentry. Alerts, error reports and logs never carry personal data: Sentry collects nothing personal (`lib/ops/sentryPrivacy.ts`) and everything is scrubbed (`lib/ops/scrub.ts`).
- **Health page:** `/api/health` must stay fast and honest; add a check there for any new outside dependency.
- **Mainstream tools only:** prefer what's already here (Next.js, TypeScript, Vitest, Playwright, Vercel, GitHub Actions, Sentry, Supabase planned). A new library needs a reason a hired developer would accept. Comment code so a newcomer understands why, not just what.

## Architecture rules
- Stack: Next.js (App Router) + TypeScript. Supabase comes later for saved data. Keep it simple and boring.
- This Next.js version differs from older ones: read `node_modules/next/dist/docs/` before using an API you aren't sure of.
- **All loan data goes through `/lib/los`** (the `LosClient` interface in `lib/los/types.ts`). Today `LOS_PROVIDER=mock`. Nothing else reads loan data directly.
- **Every Encompass call goes through the one connector** (`lib/los/connector/`, interface `EncompassConnector`). Only `lib/los` may use it; the sync engine (`lib/los/sync.ts`) knows it only by its interface. Swapping Encompass systems = one new connector file + one setting (`ENCOMPASS_CONNECTOR`, today only `mock`). The connector has no unlock or release method, on purpose.
- **Business rules live in `/lib/domain`** (and `/lib/pricing`, `/lib/compliance`, `/lib/fees`, `/lib/docs`) as pure functions: loan + context in, answer out. Screens only display what the rules return.
- Encompass field IDs and API assumptions are checked against official ICE docs and recorded in `docs/encompass-verification.md` (and on each field in `lib/los/encompassFields.ts`). Anything not confirmed there stays marked **UNVERIFIED**. Never mark something confirmed without an ICE source.
- Tests sit next to the code as `*.test.ts`. The product-rule checks live in `checks/`. Browser walk-throughs live in `e2e/`. Specs live in `specs/`.

## Definition of done
A change is done only when all of these are true:
- `npm test` passes (unit tests plus the product-rule checks in `checks/`).
- `npm run build` passes.
- `npm run test:e2e` passes (the broker walk-through in the browser), when the change touches a screen.
- Every acceptance criterion in the spec has a test that proves it, or a written reason why it can't be tested automatically.
- No test was weakened, skipped or deleted to get a pass. If a test seems wrong, flag it for Zach; don't change it.
- The compliance reviewer has no open blocking issues and no unanswered "NEEDS HUMAN REVIEW" items.

## Which check proves which rule
| Rule | Check |
|---|---|
| 1. Upload never submits; partial and resubmit work | `checks/conditions.test.ts`, `e2e/broker-conditions.spec.ts` |
| 2. Every URLA field on the 1003 | `checks/urla-coverage.test.ts` (list: `checks/urla-fields.csv`) |
| 3. System of record, two-way sync | `checks/two-way-sync.test.ts` |
| 6. Encompass file locks | `checks/file-locks.test.ts` |
| 7. Section-level editing | `checks/section-editing.test.ts` |
| 8. Underwriter lockout | `checks/underwriter-lockout.test.ts` |
| Loan chat (spec `specs/loan-chat.md`) | `lib/domain/chat.test.ts`, `checks/loan-chat.test.ts`, `e2e/loan-chat.spec.ts` |
| Safety: fake data only | `checks/no-real-pii.test.ts` |
| Safety: no secrets, no production systems, one connector | `checks/safety.test.ts` |
| Reliability: staging/production, approval-only releases, rollback, error tracking, mainstream tools | `checks/environments.test.ts` |
| Reliability: audit log of every loan change | `checks/audit-log.test.ts` |
| Reliability: business alerts | `checks/business-alerts.test.ts` |
| Total loan amount from Encompass (spec `specs/total-loan-amount.md`) | `lib/domain/totalLoan.test.ts`, `checks/total-loan-amount.test.ts`, `e2e/total-loan-amount.spec.ts` |
| Encompass assumptions checked against ICE docs | `checks/encompass-verification.test.ts` (record: `docs/encompass-verification.md`) |

## The agents
Defined in `.claude/agents/`. Each reads this file first.

| Agent | Job | Writes code? |
|---|---|---|
| planner | Turns a feature request into a short spec with acceptance criteria and the tests that prove it. Asks Zach when mortgage logic is unclear. | No (writes specs in `specs/` only) |
| builder | Writes code to meet the spec and make the tests pass. Small, focused changes. | Yes |
| tester | Runs every test, then uses the app like a broker or processor. Reports exactly what failed and how to reproduce it. | No |
| compliance-reviewer | Reviews the change against TRID, QM/ATR, Fannie Mae, Freddie Mac, FHA, URLA completeness and PII handling. Lists issues by severity. | No |
| lessons-keeper | Adds short lessons to the bottom of this file after each cycle. | Only the Lessons Learned section |

Subagents can't talk to Zach directly. When one has a question, it returns the question to the main session, which asks Zach and passes the answer back.

## The loop (`/build-feature <description>`)
1. **planner** writes the spec to `specs/<feature-slug>.md`: what it does, acceptance criteria, the tests that prove each one, and open questions. If there are open mortgage-logic questions, **stop and ask Zach** before building.
2. **builder** creates a branch `feature/<feature-slug>` from `main`, writes the tests from the spec first, then the code, and commits.
   - If the builder thinks a test is wrong, stop and ask Zach. Tests are never weakened to get a pass.
3. **tester** runs the full suite and the broker walk-through and writes a pass/fail report.
   - Tests fail → send the failure report back to builder. That is one **round**.
4. **compliance-reviewer** reviews the change.
   - Blocking issues → send them back to builder. This also counts as a round.
   - Any "NEEDS HUMAN REVIEW" item → **stop and ask Zach**.
5. **Round limit: 5.** If tests or blocking issues are still open after 5 rounds, stop and explain the problem to Zach in plain language: what's failing, what was tried, and what decision is needed.
6. **lessons-keeper** records what went wrong this cycle in Lessons Learned.
7. **Final summary to Zach:** what was built, which tests prove it, open compliance questions, and what he should click through himself. Then wait.

**Never merge to `main` without Zach's approval.** Push the branch only if a GitHub remote exists, so a preview link can be created.

## Fixing bugs (`/fix-bug <what happened>`)
Reproduce the bug as a failing test (builder, on `fix/<slug>`) → builder fixes it → tester runs the full suite → compliance-reviewer checks → send to **staging** and give Zach click-through steps → **Zach approves on staging** → Zach presses "Release to production" → lessons-keeper. Same 5-round limit. If production is broken right now, tell Zach to roll back first.

## Severity levels (compliance-reviewer)
- **Blocking:** breaks a product or safety rule, or a regulatory requirement (for example a TRID timing or tolerance error, a missing URLA field, real PII).
- **Should fix:** wrong but not dangerous; fix before Zach demos it.
- **Note:** a suggestion.
- **NEEDS HUMAN REVIEW:** the reviewer isn't sure. Never treated as approved.

## Lessons Learned
One line per lesson: what went wrong, and the rule that prevents it. Newest last. Agents may add lines here; only the lessons-keeper removes duplicates. Never edit the rules above from here.

- 2026-12-16 tests: a chat test assumed a new message would be newest, but sample messages are stamped later "today" → tests that post messages must post on a later day than the sample data (mockLoans dates are relative to today).
- 2026-12-16 checks: when rule 8 changed to allow messages, 9 lockout checks broke because they used a message as the trigger → trigger lockout checks with a real loan edit (e.g. a 1003 field), never with chat or messages.
- 2026-12-16 e2e: Playwright selectOption can't match an option label by pattern → pick options by their text with the pick() helper in e2e/loan-chat.spec.ts.
- 2026-12-17 checks: the test loan in checks/fixtures.ts had no Encompass total, so the first sync looked like a change → test loans must start the way Encompass would have them (approvedLoan() now carries totalLoan).
- 2026-12-17 e2e: a walk-through tried to edit the loan amount on a rate-locked sample loan (read-only by design) → every FHA/VA sample loan is locked; prove amount changes in checks/ with the sync engine, or use an unlocked conventional loan.
- 2026-12-17 deploy: the first staging build failed with "No Output Directory named dist", because Vercel guessed Vite from the preview tool → vercel.json names the framework (nextjs) and checks/environments.test.ts guards it.
