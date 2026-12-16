/**
 * Pricing inputs edited on the Pricing screen. Each one writes to the 1003 (one source of truth),
 * so the 1003, the pricing and every other screen stay in step.
 * Pure functions: `factProblem` says why a change isn't allowed; `applyFact` makes it on a copy of the loan.
 */
import type { Loan } from "../los/types";
import { CONSTRUCTION_CLOSING, STATES, listDef, num, txnOf, urlaLockedReason } from "../domain/urla";
import { OCCUPANCIES, PROP_TYPES, PURPOSES, type Occupancy, type PropType, type Purpose } from "./products";
import { TXNS, TXN_LABEL, type Txn } from "./basis";
import { isFirstTimeBuyer, occupancyOf, propTypeOf, purposeOf } from "./scenario";

export type MoneyFact = "sales" | "value" | "subFin" | "reno" | "lot" | "build";
export type PricingFact =
  | { k: "purpose"; v: Purpose }
  | { k: "occupancy"; v: Occupancy }
  | { k: "propType"; v: PropType }
  | { k: "units"; v: number }
  | { k: "state"; v: string }
  | { k: MoneyFact; v: number }
  | { k: "fthb"; v: boolean }
  | { k: "txn"; v: Txn }
  | { k: "closing"; v: string };

export const FACT_LABEL: Record<PricingFact["k"], string> = {
  purpose: "Loan purpose", occupancy: "Occupancy", propType: "Property type", units: "Units", state: "Property state",
  sales: "Sales price", value: "Appraised value", subFin: "Subordinate financing", fthb: "First-time homebuyer",
  txn: "Transaction type", reno: "Renovation costs", lot: "Lot price", build: "Construction costs", closing: "Construction closing",
};
const URLA_OCC: Record<Occupancy, string> = { "Primary residence": "Primary Residence", "Second home": "Second Home", "Investment property": "Investment Property" };
const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

/** Subordinate financing on 4b: editable here only when there's at most one new mortgage. */
export const subFinRows = (l: Loan) => (l.urla.newMortgagesDna ? 0 : l.urla.newMortgages.length);
const disclosed = (l: Loan) => l.stage >= 2;

export function currentFact(l: Loan, k: PricingFact["k"]): string | number | boolean {
  const u = l.urla;
  switch (k) {
    case "purpose": return purposeOf(l);
    case "occupancy": return occupancyOf(l);
    case "propType": return propTypeOf(l);
    case "units": return Math.max(1, num(u.property.units) || 1);
    case "state": return u.property.state.trim().toUpperCase();
    case "sales": return num(u.property.salesPrice);
    case "value": return num(u.property.value);
    case "subFin": return u.newMortgagesDna ? 0 : u.newMortgages.reduce((s, m) => s + num(m.amount), 0);
    case "fthb": return isFirstTimeBuyer(l);
    case "txn": return txnOf(l);
    case "reno": return num(u.l4.improvements);
    case "lot": return num(u.l1.lotCost);
    case "build": return num(u.l1.constructionCosts);
    case "closing": return u.l1.constructionClosing;
  }
}

export function factProblem(l: Loan, f: PricingFact): string | null {
  const locked = urlaLockedReason(l); if (locked) return locked;
  if (currentFact(l, f.k) === f.v) return "Nothing changed.";
  const purchase = l.purpose === "Purchase";
  switch (f.k) {
    case "purpose": {
      if (!PURPOSES.includes(f.v)) return "Pick a loan purpose.";
      const toPurchase = f.v === "Purchase";
      if (toPurchase !== purchase && disclosed(l)) return "The Loan Estimate has gone out. Switching between purchase and refinance needs a new application.";
      if (f.v === "Cash-out refinance" && txnOf(l) === "Construction") return "Cash-out refinances can't be construction-to-permanent loans.";
      return null;
    }
    case "occupancy": return OCCUPANCIES.includes(f.v) ? null : "Pick an occupancy.";
    case "propType": return PROP_TYPES.includes(f.v) ? null : "Pick a property type.";
    case "units": return [1, 2, 3, 4].includes(f.v) ? null : "Pick 1 to 4 units.";
    case "state": return STATES.includes(f.v) ? null : "Pick a state.";
    case "fthb": return purchase ? null : "First-time homebuyer only applies to purchases.";
    case "txn": {
      if (!TXNS.includes(f.v)) return "Pick a transaction type.";
      if (f.v === "Construction" && purposeOf(l) === "Cash-out refinance") return "Cash-out refinances can't be construction-to-permanent loans.";
      return null;
    }
    case "closing": return CONSTRUCTION_CLOSING.includes(f.v) ? null : "Pick single- or two-closing.";
    default: {
      const v = f.v;
      if (!Number.isFinite(v) || v < 0 || v > 50_000_000) return "Enter a dollar amount.";
      if ((f.k === "sales" || f.k === "value") && v <= 0) return `Enter the ${FACT_LABEL[f.k].toLowerCase()}.`;
      if (f.k === "sales" && !purchase) return "Sales price only applies to purchases.";
      if (f.k === "subFin" && subFinRows(l) > 1) return `There are ${subFinRows(l)} new mortgages on the 1003 (section 4b). Change them there.`;
      if (f.k === "reno" && txnOf(l) !== "Renovation") return "Set the transaction type to renovation first.";
      if ((f.k === "lot" || f.k === "build") && txnOf(l) !== "Construction") return "Set the transaction type to construction first.";
      return null;
    }
  }
}

/** Makes the change on `loan` (already a copy) and returns the Activity text. */
export function applyFact(loan: Loan, f: PricingFact): string {
  const blankMortgage = () => listDef("newMortgages")!.blank() as Loan["urla"]["newMortgages"][number];
  const u = loan.urla, before = currentFact(loan, f.k);
  const show = (v: unknown) => (typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "number" && f.k !== "units" ? usd(v) : String(v ?? "") || "blank");
  switch (f.k) {
    case "purpose":
      loan.purpose = f.v === "Purchase" ? "Purchase" : "Refinance";
      u.l1.refiType = f.v === "Purchase" ? "" : f.v === "Cash-out refinance" ? "Cash Out" : u.l1.refiType === "No Cash Out" ? "No Cash Out" : "Limited Cash Out";
      break;
    case "occupancy": u.property.occupancy = URLA_OCC[f.v]; break;
    case "propType":
      u.property.manufactured = f.v === "Manufactured" ? "Yes" : "No";
      if (f.v === "PUD") u.l1.projectType = "Planned Unit Development (PUD)";
      else if (f.v === "Condo") u.l1.projectType = /^Cooperative/.test(u.l1.projectType) ? u.l1.projectType : "Condominium";
      else if (f.v === "Single family") u.l1.projectType = "Property is not located in a project";
      break;
    case "units": u.property.units = String(f.v); break;
    case "state": u.property.state = f.v; break;
    case "sales": u.property.salesPrice = String(Math.round(f.v)); break;
    case "value": u.property.value = String(Math.round(f.v)); break;
    case "subFin":
      if (f.v === 0) { u.newMortgages = []; u.newMortgagesDna = true; }
      else {
        if (u.newMortgagesDna || !u.newMortgages.length) { u.newMortgagesDna = false; u.newMortgages = [blankMortgage()]; }
        u.newMortgages[0].amount = String(Math.round(f.v));
      }
      break;
    case "fthb":
      // Declaration A1: has the borrower owned a home in the last 3 years? First-time homebuyer = "No" for every borrower.
      if (f.v) u.borrowers.forEach((b) => { b.decl.A1 = "No"; });
      else u.borrowers[0].decl.A1 = "Yes";
      break;
    case "txn":
      u.l1.renovation = f.v === "Renovation";
      u.l1.construction = f.v === "Construction";
      if (f.v === "Construction" && !u.l1.constructionClosing) u.l1.constructionClosing = "Single-Closing";
      break;
    case "reno": u.l4.improvements = String(Math.round(f.v)); break;
    case "lot": u.l1.lotCost = String(Math.round(f.v)); break;
    case "build": u.l1.constructionCosts = String(Math.round(f.v)); break;
    case "closing": u.l1.constructionClosing = f.v; break;
  }
  const v = f.k === "txn" ? TXN_LABEL[f.v] : f.v, b = f.k === "txn" ? TXN_LABEL[before as Txn] : before;
  return `${FACT_LABEL[f.k]} changed on Pricing from ${show(b)} to ${show(v)} (updates the 1003)`;
}
