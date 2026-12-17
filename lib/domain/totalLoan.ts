/**
 * Total loan amount (spec: specs/total-loan-amount.md).
 *
 * Encompass calculates the total loan amount (field 2): base loan amount (1109) plus any financed FHA upfront MIP,
 * VA funding fee or USDA guarantee fee. TPO Layer never sends it; it reads Encompass's figure (Zach, 2026-12-17).
 * Until Encompass has calculated it for the current base amount (e.g. just after a broker changes the amount),
 * TPO Layer shows its own estimate, labeled as an estimate. If the two disagree, the loan shows a warning.
 * Pure rules: the loan in, what to show out.
 */
import type { Loan } from "../los/types";
import { urlaNumbers } from "./urla";
import { money } from "./calendar";

/** TPO Layer's estimate: base amount plus the financed fee for the loan's program (same rates as the 1003 L4 and pricing). */
export function estimatedTotal(l: Loan): number {
  const n = urlaNumbers(l);
  return n.I + n.finMI;
}

export interface TotalView { amount: number; source: "encompass" | "estimate"; label: string; warning?: string }

export function totalLoanView(l: Loan): TotalView {
  const est = estimatedTotal(l), enc = l.totalLoan;
  if (!enc || enc.base !== l.amount) return { amount: est, source: "estimate", label: "Estimated – updating from Encompass" };
  const gap = Math.abs(enc.amount - est);
  return {
    amount: enc.amount, source: "encompass", label: "From Encompass",
    ...(gap >= 1 ? { warning: `Encompass's total loan amount (${money(enc.amount)}) differs from TPO Layer's estimate (${money(est)}) by ${money(Math.round(gap))}. Check that the FHA upfront MIP, VA funding fee or USDA guarantee fee is set to financed (or not) the same way on both sides.` } : {}),
  };
}
