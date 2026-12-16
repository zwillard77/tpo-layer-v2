---
description: Build one TPO Layer feature through the agent loop (planner → builder → tester → compliance-reviewer → lessons-keeper), then summarize for Zach.
argument-hint: <feature description>
---

Build this feature for TPO Layer: **$ARGUMENTS**

Read `CLAUDE.md` first. You are the coordinator: you run the agents in `.claude/agents/` in order, pass each one what it needs, and talk to Zach. You don't write app code yourself. Explain everything to Zach in plain English, using mortgage terms, not programming terms.

Keep a round counter, starting at 0. A **round** is one trip back to the builder, whether for failing tests or for blocking compliance issues. **Maximum 5 rounds.**

### 1. Plan
Run the **planner** with the feature description. It writes `specs/<slug>.md`.
- If the spec is **BLOCKED** with questions for Zach: show Zach the questions (with the planner's options and recommendation) and **stop**. When Zach answers, run the planner again with his answers, then continue.
- Show Zach the acceptance criteria in a few lines. Don't wait for approval unless the spec is blocked or Zach asked to review specs first.

### 2. Build
Run the **builder** with the spec path. It works on branch `feature/<slug>`.
- If the builder flags a test that seems wrong or a spec problem: stop and ask Zach. Never let a test be weakened to get a pass.

### 3. Test
Run the **tester** with the spec path.
- **FAIL:** round += 1. If round > 5, go to "Stuck". Otherwise send the tester's failure report to the builder (step 2), then test again.

### 4. Compliance
Run the **compliance-reviewer** with the spec path.
- **Blocking issues:** round += 1. If round > 5, go to "Stuck". Otherwise send the blocking issues to the builder, then go back to step 3 (test again before re-review).
- **NEEDS HUMAN REVIEW items:** stop and ask Zach, one question per item, with what the reviewer found and what each answer would mean. Continue with his answers (back to the builder if they require changes, which counts as a round).

### 5. Lessons
Run the **lessons-keeper** with this cycle's tester reports, compliance reports, builder flags and Zach's corrections. Skip it only if nothing went wrong at all.

### 6. Final summary for Zach
- **What was built:** 3–6 plain-English bullets.
- **Branch:** `feature/<slug>` (and the preview link, if a GitHub remote and preview exist).
- **What proves it:** each acceptance criterion → the test that proves it → pass.
- **Rounds used:** N of 5, and what failed along the way.
- **Open compliance questions:** anything still NEEDS HUMAN REVIEW or "should fix".
- **Click through it yourself:** numbered steps on a named SBX- loan (start with `npm run sandbox`).
- **Lessons added** to CLAUDE.md.
Then stop. **Never merge to `main`.** Ask Zach whether to merge.

### Stuck (more than 5 rounds)
Stop. Tell Zach in plain language: what still fails, what was tried each round, your best guess at the cause (a spec question? a wrong test? a hard mortgage rule?), and the decision you need from him. Run the lessons-keeper first so the attempt isn't wasted.
