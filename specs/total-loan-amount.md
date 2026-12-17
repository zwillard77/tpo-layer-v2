# Total loan amount from Encompass
Status: READY (Zach agreed 2026-12-17)
Slug: total-loan-amount   Branch: feature/total-loan-amount (built on chore/verify-encompass)

## What it does (plain English)
Both loan amounts are synced. The **base loan amount** (Encompass field 1109) stays two-way and owned by TPO Layer: the broker structures it. The **total loan amount** (field 2: base plus financed MI, FHA UFMIP, VA funding fee or USDA guarantee fee) is **calculated by Encompass only**. TPO Layer reads it and never sends it back. After a broker changes the base amount, TPO Layer shows its own estimate labeled "Estimated – updating from Encompass" until Encompass's recalculated total arrives. If Encompass's total differs from TPO Layer's estimate, the loan shows a warning.

## Decisions (Zach, 2026-12-17)
- Both amounts sync; total loan amount is Encompass's calculation, read-only in TPO Layer.

## Acceptance criteria
AC1. The loan's total loan amount comes from Encompass (field 2) and shows on the loan as "Total loan amount … From Encompass".
AC2. TPO Layer never sends the total loan amount (field 2) to Encompass, in any update.
AC3. When the base amount changes in TPO Layer, the total shows TPO Layer's estimate labeled "Estimated – updating from Encompass" until Encompass's total for the new base amount arrives.
AC4. If Encompass's total (for the current base amount) differs from TPO Layer's estimate by $1 or more, the loan shows a plain-English warning naming both amounts and what to check (financed MI/UFMIP/funding fee settings).
AC5. A change to the total that arrives from Encompass is recorded in the activity and the audit log.
AC6. The field record (docs/encompass-verification.md, lib/los/encompassFields.ts) lists field 2 as confirmed, owned by Encompass, one-way.

## Tests that prove it
| AC | Test | Kind |
|---|---|---|
| AC1, AC3, AC4 | `lib/domain/totalLoan.test.ts`: what to show and when to warn | rule test |
| AC1, AC2, AC3, AC4, AC5 | `checks/total-loan-amount.test.ts`: Encompass calculates, TPO reads, never pushes, estimate until recalculated, mismatch warning, audit | product check |
| AC1 | `e2e/total-loan-amount.spec.ts`: the Pricing tab shows Encompass's total, "From Encompass" and the financed MIP | browser walk-through (AC3 isn't walked through in the browser: every FHA/VA sample loan is rate-locked, so its base amount is read-only there; AC3 is proven in the product check) |
| AC6 | `checks/encompass-verification.test.ts` (existing) | product check |

## Ingredients
Encompass needs the inputs to calculate the total: the base amount (1109), loan type / program, and the 1003 L4 financed-MI amount. These already travel (1109 field, the 1003). Mapping each financing input to its own Encompass field waits for a sandbox (field IDs not yet confirmed).

## Out of scope / Later
Confirming whether field 2 can be overridden by hand in Encompass (sandbox test; either way TPO Layer never writes it). Mapping individual UFMIP/funding-fee Encompass fields.

## Questions for Zach
None blocking.
