/** Builds a pricing scenario from a loan's 1003 plus its pricing inputs. */
import type { Loan } from "../los/types";
import { num, txnOf, urlaNumbers } from "../domain/urla";
import type { Scenario } from "./engine";
import type { Occupancy, PropType, Purpose } from "./products";

export const purposeOf = (l: Loan): Purpose =>
  l.purpose === "Purchase" ? "Purchase" : l.urla.l1.refiType === "Cash Out" ? "Cash-out refinance" : "Rate/term refinance";
export const occupancyOf = (l: Loan): Occupancy => {
  const o = l.urla.property.occupancy;
  return o === "Second Home" ? "Second home" : o === "Investment Property" ? "Investment property" : "Primary residence";
};
export const propTypeOf = (l: Loan): PropType => {
  if (l.urla.property.manufactured === "Yes") return "Manufactured";
  const p = l.urla.l1.projectType;
  return /^Condominium|^Cooperative/.test(p) ? "Condo" : /^Planned/.test(p) ? "PUD" : "Single family";
};
/** First-time homebuyer: a purchase where no borrower has owned a home in the last 3 years (declaration A1). */
export const isFirstTimeBuyer = (l: Loan) => l.purpose === "Purchase" && l.urla.borrowers.every((b) => b.decl.A1 !== "Yes");

export function scenarioFromLoan(l: Loan, o: { rate?: number } = {}): Scenario {
  const u = l.urla, n = urlaNumbers(o.rate != null ? { ...l, rate: o.rate } : l), p = l.pricing;
  return {
    channel: l.channel, purpose: purposeOf(l), occupancy: occupancyOf(l), propType: propTypeOf(l), units: Math.max(1, num(u.property.units) || 1),
    amount: l.amount, value: n.value, sales: n.sales, subFin: n.J, fico: l.fico, dti: n.income > 0 ? n.back : null,
    state: u.property.state.trim().toUpperCase(),
    fthb: isFirstTimeBuyer(l), ami100: p.ami100, escrowWaived: p.escrowWaived,
    areaLimit: num(p.areaLimit), fhaAreaLimit: num(p.fhaAreaLimit), vaEligible: p.vaEligible, usdaEligible: p.usdaEligible,
    lockDays: p.lockDays, comp: p.comp,
    txn: txnOf(l), reno: num(u.l4.improvements), lot: num(u.l1.lotCost), build: num(u.l1.constructionCosts), closing: u.l1.constructionClosing,
  };
}
