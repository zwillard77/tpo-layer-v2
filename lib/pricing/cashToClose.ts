/**
 * Estimated cash to close at a given rate (Loan Estimate "Calculating Cash to Close" style).
 * Pure: loan + pricing config + rate in, breakdown out.
 *
 * Sources: purchase price, payoffs and loans from the 1003 (L4 lines A-E, I-J, credits L-M);
 * closing costs, prepaids and escrows from the Fees section (borrower-paid);
 * prepaid interest and discount points or lender credit from the pricing engine at that rate.
 */
import type { Loan } from "../los/types";
import type { PricingConfig } from "./config";
import { urlaNumbers } from "../domain/urla";
import { brokerComp, prepaidInterest, priceAt } from "../compliance/compliance";
import { isND } from "../domain/stages";

export interface CashToClose {
  rate: number;
  price: number | null;        // final price to the borrower (null on correspondent loans)
  // due from the borrower
  purchase: number; otherDue: number; payoffs: number;  // A; B+C (improvements, land); D+E (refi payoffs, debts paid off)
  closingCosts: number;        // borrower-paid fees, sections A B C E H (not prepaids, escrows or discount-point fees)
  pointsFees: number;          // borrower-paid fees named "Discount points"
  bpc: number;                 // borrower-paid broker comp (set in Pricing)
  prepaids: number;            // section F + prepaid interest at this rate
  prepaidInterest: number;
  escrow: number;              // section G
  points: number;              // discount points at this rate (price below par)
  totalDue: number;
  // paid for the borrower
  loans: number;               // I + financed MI/funding fee + J
  sellerCredits: number;       // seller-paid fees + L4 seller credits
  otherCredits: number;        // L4 M: earnest money, employer assistance, gift of equity...
  lenderCredit: number;        // credit used at this rate (price above par), capped at the costs it can pay
  lenderCreditLost: number;    // credit that can't be used because it's more than the costs
  totalCredits: number;
  cash: number;                // > 0 = borrower brings this; < 0 = cash back
  available: number;           // liquid assets on the 1003
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function cashToClose(l: Loan, c: PricingConfig, rate: number): CashToClose {
  const n = urlaNumbers({ ...l, rate }), nd = isND(l);
  const bp = l.fees.filter((f) => f.paidBy === "Borrower"), sum = (fs: typeof bp) => fs.reduce((s, f) => s + f.amount, 0);
  const isPts = (f: { name: string }) => /discount points/i.test(f.name);
  const closingCosts = sum(bp.filter((f) => f.sec !== "F" && f.sec !== "G" && !isPts(f)));
  const pointsFees = sum(bp.filter(isPts));
  const pi = prepaidInterest(l, rate), prepaids = sum(bp.filter((f) => f.sec === "F")) + pi, escrow = sum(bp.filter((f) => f.sec === "G"));
  const bc = brokerComp(l, c), bpc = bc.kind === "BPC" ? bc.dollars : 0;
  const price = nd ? null : priceAt(l, c, rate);
  const dollars = price == null ? 0 : ((price - 100) / 100) * l.amount;
  const points = dollars < 0 ? -dollars : 0, credit = dollars > 0 ? dollars : 0;

  // A lender credit can only pay closing costs, prepaids and escrows (not the down payment).
  const creditable = closingCosts + pointsFees + bpc + prepaids + escrow;
  const lenderCredit = Math.min(credit, creditable), lenderCreditLost = credit - lenderCredit;

  const purchase = n.A, otherDue = n.B + n.C, payoffs = n.D + n.E;
  const totalDue = purchase + otherDue + payoffs + closingCosts + pointsFees + bpc + prepaids + escrow + points;
  const loans = n.I + n.finMI + n.J;
  const sellerCredits = n.L; // seller-paid fees are left out of the borrower's costs, so only the 1003 seller credits (L4 line L) apply
  const otherCredits = n.M;
  const totalCredits = sellerCredits + otherCredits + lenderCredit;
  return {
    rate, price, purchase: r2(purchase), otherDue: r2(otherDue), payoffs: r2(payoffs), closingCosts: r2(closingCosts), pointsFees: r2(pointsFees), bpc: r2(bpc),
    prepaids: r2(prepaids), prepaidInterest: pi, escrow: r2(escrow), points: r2(points), totalDue: r2(totalDue),
    loans: r2(loans), sellerCredits: r2(sellerCredits), otherCredits: r2(otherCredits), lenderCredit: r2(lenderCredit), lenderCreditLost: r2(lenderCreditLost),
    totalCredits: r2(totalCredits), cash: r2(totalDue - loans - totalCredits), available: r2(n.liquid),
  };
}
