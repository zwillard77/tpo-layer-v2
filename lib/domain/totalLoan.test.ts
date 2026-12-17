import { describe, expect, it } from "vitest";
import { estimatedTotal, totalLoanView } from "./totalLoan";
import { toDate } from "./calendar";
import { mockLoans } from "../los/mockEncompass";
import type { Loan } from "../los/types";

const loans = mockLoans(toDate("2026-12-03"));
const fha = () => structuredClone(loans.find((l) => /^FHA/.test(l.program) && !l.side)!);
const conv = () => structuredClone(loans.find((l) => /^Conventional/.test(l.program) && !l.side)!);

describe("TPO Layer's estimate of the total loan amount", () => {
  it("conventional: nothing financed, so total = base", () => {
    const l = conv();
    expect(estimatedTotal(l)).toBe(l.amount);
  });
  it("FHA: base plus 1.75% upfront MIP", () => {
    const l = fha();
    expect(estimatedTotal(l)).toBe(l.amount + Math.round(l.amount * 0.0175));
  });
});

describe("what the loan shows (AC1, AC3, AC4)", () => {
  it("shows Encompass's total when Encompass calculated it for the current base amount", () => {
    const l: Loan = { ...fha(), totalLoan: { amount: 0, base: 0 } };
    l.totalLoan = { amount: estimatedTotal(l), base: l.amount };
    expect(totalLoanView(l)).toEqual({ amount: estimatedTotal(l), source: "encompass", label: "From Encompass" });
  });
  it("after the base amount changes, shows the estimate until Encompass recalculates", () => {
    const l = fha();
    l.totalLoan = { amount: estimatedTotal(l), base: l.amount };
    l.amount += 10_000;
    expect(totalLoanView(l)).toEqual({ amount: estimatedTotal(l), source: "estimate", label: "Estimated – updating from Encompass" });
  });
  it("with no total from Encompass yet, shows the estimate", () => {
    const l = { ...conv(), totalLoan: undefined };
    expect(totalLoanView(l).source).toBe("estimate");
  });
  it("warns when Encompass's total differs from the estimate by $1 or more, naming both amounts", () => {
    const l = fha();
    const est = estimatedTotal(l);
    l.totalLoan = { amount: l.amount, base: l.amount }; // Encompass didn't finance the UFMIP
    const v = totalLoanView(l);
    expect(v.amount).toBe(l.amount);
    expect(v.warning).toBe(`Encompass's total loan amount ($${l.amount.toLocaleString("en-US")}) differs from TPO Layer's estimate ($${est.toLocaleString("en-US")}) by $${(est - l.amount).toLocaleString("en-US")}. Check that the FHA upfront MIP, VA funding fee or USDA guarantee fee is set to financed (or not) the same way on both sides.`);
  });
  it("no warning for a difference under $1", () => {
    const l = conv();
    l.totalLoan = { amount: l.amount + 0.4, base: l.amount };
    expect(totalLoanView(l).warning).toBeUndefined();
  });
});
