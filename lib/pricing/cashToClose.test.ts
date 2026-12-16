import { describe, expect, it } from "vitest";
import { toDate } from "../domain/calendar";
import { mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "./config";
import { cashToClose } from "./cashToClose";
import { ladder } from "./engine";
import { scenarioFromLoan } from "./scenario";
import { urlaNumbers } from "../domain/urla";
import { priceAt, prepaidInterest } from "../compliance/compliance";

const today = toDate("2026-12-03"), c = defaultConfig(today), loans = mockLoans(today);
const purchase = loans.find((l) => l.purpose === "Purchase" && l.channel === "Wholesale" && l.stage < 9)!;
const refi = loans.find((l) => l.purpose !== "Purchase" && l.channel === "Wholesale" && l.stage < 9)!;
const nd = loans.find((l) => l.channel === "Non-Delegated" && l.stage < 9)!;
const rates = (l: typeof purchase) => ladder(c, scenarioFromLoan(l), l.productId, l.pricing.lockDays).rows.map((q) => q.rate);

describe("cash to close", () => {
  it("adds up: total due minus loans and credits", () => {
    for (const l of [purchase, refi, nd]) for (const r of rates(l)) {
      const x = cashToClose(l, c, r);
      const due = x.purchase + x.otherDue + x.payoffs + x.closingCosts + x.pointsFees + x.bpc + x.prepaids + x.escrow + x.points;
      expect(x.totalDue).toBeCloseTo(due, 1);
      expect(x.totalCredits).toBeCloseTo(x.sellerCredits + x.otherCredits + x.lenderCredit, 1);
      expect(x.cash).toBeCloseTo(x.totalDue - x.loans - x.totalCredits, 1);
    }
  });
  it("uses the 1003 for price, loans and credits, and Fees for closing costs", () => {
    const x = cashToClose(purchase, c, purchase.rate), n = urlaNumbers(purchase);
    expect(x.purchase).toBe(n.A);
    expect(x.loans).toBeCloseTo(n.I + n.finMI + n.J, 1);
    expect(x.otherCredits).toBe(n.M);
    const bp = purchase.fees.filter((f) => f.paidBy === "Borrower");
    expect(x.closingCosts).toBeCloseTo(bp.filter((f) => f.sec !== "F" && f.sec !== "G").reduce((s, f) => s + f.amount, 0), 1);
    expect(x.prepaidInterest).toBe(prepaidInterest(purchase, purchase.rate));
  });
  it("points below par raise cash to close; a lender credit above par lowers it", () => {
    for (const l of [purchase, refi]) {
      const rs = rates(l), lo = cashToClose(l, c, rs[0]), hi = cashToClose(l, c, rs[rs.length - 1]);
      expect(priceAt(l, c, rs[0])).toBeLessThan(100);
      expect(lo.points).toBeGreaterThan(0);
      expect(hi.lenderCredit + hi.lenderCreditLost).toBeGreaterThan(0);
      expect(lo.cash).toBeGreaterThan(hi.cash);
      // points equal the price shortfall in dollars
      expect(lo.points).toBeCloseTo(((100 - priceAt(l, c, rs[0])) / 100) * l.amount, 1);
    }
  });
  it("a lender credit only pays costs, prepaids and escrows; the rest is unused", () => {
    const l = { ...purchase, fees: purchase.fees.filter((f) => f.name === "Appraisal fee") };
    const rs = rates(l), x = cashToClose(l, c, rs[rs.length - 1]);
    expect(x.lenderCredit).toBeCloseTo(x.closingCosts + x.prepaids + x.escrow + x.bpc + x.pointsFees, 1);
    expect(x.lenderCreditLost).toBeGreaterThan(0);
  });
  it("correspondent loans: the rate sheet price doesn't change the borrower's cash to close", () => {
    const rs = rates(nd), a = cashToClose(nd, c, rs[0]), b = cashToClose(nd, c, rs[rs.length - 1]);
    expect(a.points + a.lenderCredit + b.points + b.lenderCredit).toBe(0);
    expect(b.cash - a.cash).toBeCloseTo(b.prepaidInterest - a.prepaidInterest, 1);
  });
});
