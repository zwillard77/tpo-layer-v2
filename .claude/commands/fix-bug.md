---
description: Fix one TPO Layer bug the safe way: reproduce it as a failing test → builder fixes → tester runs everything → compliance check → Zach approves on staging.
argument-hint: <what's wrong, in plain words: who, which loan or screen, what happened, what should have happened>
---

Fix this bug in TPO Layer: **$ARGUMENTS**

Read `CLAUDE.md` and `RUNBOOK.md` first. You are the coordinator: you run the agents in `.claude/agents/`, keep Zach informed in plain English (mortgage terms, not code terms), and never touch production. Rounds work as in `/build-feature`: **maximum 5** trips back to the builder.

### 0. Understand it
Restate the bug in one or two sentences: who hit it (broker / processor / lender), where (screen, SBX- loan), what happened, what should happen. If you can't tell what "right" looks like, especially for mortgage logic (TRID dates, tolerances, eligibility, condition rules), **ask Zach before going further**. Never guess the correct mortgage behavior.
Look for clues: the alert or Sentry error Zach forwarded, the audit log for the loan (`engine.audit(loanId)`), and the Lessons Learned.

### 1. Reproduce it as a failing test
Run the **builder** with this instruction: create branch `fix/<short-slug>` from `main`, write the smallest test that shows the bug (a rule test next to the code, a check in `checks/`, or a browser walk-through in `e2e/` if it's on screen), run it, and confirm it **fails for the reason described**. Commit only the test, with a message starting `Reproduce:`. Do not fix anything yet.
- If the builder can't make it fail, stop and tell Zach: what was tried, and what extra detail would help (which loan, which steps, a screenshot).

### 2. Fix it
Run the **builder** with the failing test: make the smallest change that makes it pass, without weakening, skipping or deleting any test. Commit with a message starting `Fix:`.

### 3. Test everything
Run the **tester**: full suite (`npm test`), build, browser walk-throughs, and the bug's own steps by hand on the sandbox, plus nearby features that could have been affected.
- FAIL → round += 1 → back to step 2 with the report.

### 4. Compliance check
Run the **compliance-reviewer** on the change (`git diff main...fix/<slug>`).
- Blocking → round += 1 → back to step 2, then step 3.
- NEEDS HUMAN REVIEW → stop and ask Zach.

### 5. Put it on staging for Zach
Run `npm run staging -- fix/<slug>`. Wait for the staging site to update (the "Checks" workflow in GitHub must be green), then run `npm run health -- staging`.
Tell Zach, in plain English:
- **What was wrong** and **what was changed** (2–4 bullets).
- **The test that proves it**, and that the full suite passes.
- **Click through it on staging:** numbered steps on a named SBX- loan, ending with what he should see now.
- Any compliance notes.
Then ask: **"Approve for production?"** and stop.

### 6. Only after Zach approves
Tell Zach to press **GitHub → Actions → "Release to production"** (or, if he asks you to and the GitHub CLI is set up, run `gh workflow run release-production.yml -f confirm=RELEASE -f note="Fix: <slug>"`, which only works for him). Never release without his explicit yes in this conversation.
Run the **lessons-keeper** with what caused the bug, so it doesn't come back.

### If production is broken right now
Don't wait for the fix. Tell Zach to roll back first (RUNBOOK.md → "Roll back"), then run this workflow.
