/**
 * Federal mortgage compliance tests at a given note rate:
 *   QM points and fees (with bona fide discount points), ability-to-repay / QM status,
 *   HPML (APR vs APOR), HOEPA high-cost (rate and points-and-fees triggers), and an actuarial APR.
 * Thresholds: lib/compliance/thresholds.ts. APOR: lender setting (sample until connected to the FFIEC table).
 * The real build uses the lender's compliance engine report from Encompass; this is the partner-side preview.
 */
import type { Loan, LoanFee } from "../los/types";
import { pmt, termYears, urlaNumbers } from "../domain/urla";
import type { PricingConfig } from "../pricing/config";
import { compPoints, ladder, quote, FIN_PCT } from "../pricing/engine";
import { productById } from "../pricing/products";
import { scenarioFromLoan } from "../pricing/scenario";
import { hoepaPFLimit, qmPFLimit, qmSpreadLimit, thresholdsFor } from "./thresholds";

export interface PFItem { n: string; v: number; why: string; bf?: boolean }
export const isND = (l: Loan) => l.channel === "Non-Delegated";
const isPoints = (f: LoanFee) => /discount points/i.test(f.name);
export const aporFor = (l: Loan, c: PricingConfig) => (termYears(l) <= 15 ? c.apor.y15 : c.apor.y30);
export const prepaidInterest = (l: Loan, r: number) => Math.round(((l.amount * r) / 100 / 365) * 15 * 100) / 100;

/** Final price at a rate: the locked snapshot at the locked rate, otherwise today's sheet. */
export function priceAt(l: Loan, c: PricingConfig, r: number): number {
  if (l.lock && Math.abs(l.lock.rate - r) < 1e-6 && l.lock.productId === l.productId) return l.lock.final;
  return quote(c, scenarioFromLoan(l, { rate: r }), l.productId, r, { lockDays: l.pricing.lockDays }).final;
}
/** Starting adjusted rate: the lowest rate on the sheet priced at or above par after adjustments (and lender-paid comp). */
export function parRate(l: Loan, c: PricingConfig): number | null {
  return ladder(c, scenarioFromLoan(l), l.productId, l.pricing.lockDays).par?.rate ?? null;
}
export function bonaFide(l: Loan, c: PricingConfig) {
  const par = parRate(l, c), apor = aporFor(l, c), gap = par == null ? null : par - apor;
  const cap = gap == null ? 0 : gap <= 1 ? 2 : gap <= 2 ? 1 : 0;
  return { par, apor, gap, cap };
}
export function brokerComp(l: Loan, c: PricingConfig): { kind: "LPC" | "BPC" | "none"; pct: number; dollars: number } {
  if (isND(l)) return { kind: "none", pct: 0, dollars: 0 };
  const pct = compPoints(c, { ...scenarioFromLoan(l), comp: "LPC" }, l.productId);
  return { kind: l.pricing.comp, pct, dollars: (pct / 100) * l.amount };
}

export interface PointsAndFees {
  items: PFItem[]; excl: PFItem[]; total: number; pct: number; pts: number; pricePts: number; bf: number;
  par: number | null; apor: number; gap: number | null; cap: number;
  qLim: number; qLabel: string; hLim: number; hLabel: string; passQM: boolean; passHOEPA: boolean; year: number;
}
export function pointsAndFees(l: Loan, c: PricingConfig, r: number, year: number): PointsAndFees {
  const amt = l.amount, t = thresholdsFor(year), b = bonaFide(l, c), comp = brokerComp(l, c), p = productById(l.productId)!;
  const items: PFItem[] = [], excl: PFItem[] = [];
  const borrowerSide = (f: LoanFee) => f.paidBy !== "Lender";
  l.fees.filter((f) => f.sec === "A" && !isPoints(f) && borrowerSide(f)).forEach((f) => items.push({ n: f.name, v: f.amount, why: "Charge kept by the lender" }));
  if (comp.kind === "LPC") items.push({ n: `Lender-paid broker compensation (${comp.pct.toFixed(3)}%)`, v: comp.dollars, why: "Compensation the lender pays a mortgage broker counts" });
  if (comp.kind === "BPC") items.push({ n: `Broker compensation, borrower-paid (${comp.pct.toFixed(3)}%)`, v: comp.dollars, why: "Paid by the borrower to the mortgage broker" });
  const pricePts = isND(l) ? 0 : Math.max(0, 100 - priceAt(l, c, r));
  const feePts = l.fees.filter((f) => isPoints(f) && borrowerSide(f)).reduce((s, f) => s + f.amount, 0) / amt * 100;
  const pts = pricePts + feePts;
  const bf = b.par != null && r < b.par - 1e-9 ? Math.min(pts, b.cap) : 0;
  if (pts > 0) items.push({ n: `Discount points (${pts.toFixed(3)}% of the loan)`, v: (pts * amt) / 100, why: "Paid to buy the rate down" });
  if (bf > 0) items.push({ n: `Less bona fide discount points (${bf.toFixed(3)}%)`, v: (-bf * amt) / 100, bf: true,
    why: `Starting rate ${b.par!.toFixed(3)}% is within ${b.cap === 2 ? "1%" : "2%"} of APOR, so up to ${b.cap} point${b.cap > 1 ? "s" : ""} can be excluded` });
  l.fees.filter((f) => ["B", "C", "E", "H"].includes(f.sec)).forEach((f) => {
    if (f.affiliate && f.sec !== "E" && borrowerSide(f)) items.push({ n: f.name, v: f.amount, why: `Paid to ${f.provider}, an affiliate` });
    else excl.push({ n: f.name, v: f.amount, why: f.sec === "E" ? "Government fee" : f.paidBy === "Lender" ? "Paid by the lender" : `Paid to ${f.provider || "a third party"}, not affiliated` });
  });
  l.fees.filter((f) => f.sec === "F" || f.sec === "G").forEach((f) => excl.push({ n: f.name, v: f.amount, why: f.sec === "F" ? "Prepaid item" : "Escrow deposit" }));
  excl.push({ n: "Prepaid interest (15 days)", v: prepaidInterest(l, r), why: "Prepaid item" });
  const fin = FIN_PCT[p.type] ?? 0;
  if (fin) excl.push({ n: p.type === "FHA" ? "FHA upfront mortgage insurance premium" : p.type === "VA" ? "VA funding fee" : "USDA guarantee fee", v: amt * fin, why: "Government insurance premium" });
  const total = Math.round(items.reduce((s, i) => s + i.v, 0) * 100) / 100, q = qmPFLimit(t, amt), h = hoepaPFLimit(t, amt);
  return { items, excl, total, pct: total / amt, pts, pricePts, bf, ...b, qLim: q.lim, qLabel: q.label, hLim: h.lim, hLabel: h.label,
    passQM: total <= q.lim + 0.005, passHOEPA: total <= h.lim + 0.005, year: t.year };
}

/** APR by the actuarial method: level payment, mortgage insurance carried for the full term (simplified). */
export function aprAt(l: Loan, c: PricingConfig, r: number): number {
  const p = productById(l.productId)!, amt = l.amount, term = termYears(l), n = term * 12;
  const fin = amt * (FIN_PCT[p.type] ?? 0), mi = urlaNumbers(l).mi;
  const isFC = (f: LoanFee) => f.sec === "A" || (f.sec === "B" && /flood cert|tax service|MERS|verification|transcript/i.test(f.name));
  const fc = l.fees.filter((f) => f.paidBy === "Borrower" && isFC(f) && !isPoints(f)).reduce((s, f) => s + f.amount, 0)
    + prepaidInterest(l, r) + (l.pricing.comp === "BPC" && !isND(l) ? brokerComp(l, c).dollars : 0);
  const pts = (isND(l) ? 0 : Math.max(0, 100 - priceAt(l, c, r))) * amt / 100;
  const af = amt - fc - pts, pay = pmt(amt + fin, r, term) + mi;
  let lo = 1e-7, hi = 0.05;
  for (let k = 0; k < 100; k++) { const i = (lo + hi) / 2, pv = (pay * (1 - Math.pow(1 + i, -n))) / i; if (pv > af) lo = i; else hi = i; }
  return ((lo + hi) / 2) * 1200;
}

export type QmCls = "good" | "mid" | "bad";
export function qmStatus(l: Loan, c: PricingConfig, pf: PointsAndFees, apr: number, year: number): { qm: string; cls: QmCls; why: string } {
  const amt = l.amount, spread = apr - aporFor(l, c), lim = qmSpreadLimit(thresholdsFor(year), amt);
  const ovr = (v: number) => (v >= 0 ? `${v.toFixed(3)}% over` : `${(-v).toFixed(3)}% under`);
  if (l.urla.property.occupancy === "Investment Property") return { qm: "Exempt", cls: "mid", why: "Investment property: business-purpose credit isn't covered by the ability-to-repay rule. Confirm the business purpose in the file." };
  if (!pf.passQM) return { qm: "Non-QM", cls: "bad", why: `Points and fees of ${usd(pf.total)} are over the QM limit of ${usd(pf.qLim)}.` };
  if (/Non-QM/.test(l.program)) return { qm: "Non-QM", cls: "mid", why: "Non-QM program: underwritten to ability-to-repay without QM status." };
  if (/^VA/.test(l.program)) return { qm: "QM Safe Harbor", cls: "good", why: "VA-guaranteed loan under VA's own QM rule." };
  if (/^FHA/.test(l.program)) {
    const t = 1.15 + 0.55;
    return spread <= t ? { qm: "QM Safe Harbor", cls: "good", why: `HUD QM: APR is ${ovr(spread)} APOR, within APOR + 1.15% + the 0.55% annual MIP (${t.toFixed(2)}%).` }
      : { qm: "QM Rebuttable Presumption", cls: "mid", why: `HUD QM: APR is ${ovr(spread)} APOR, above the ${t.toFixed(2)}% safe harbor line.` };
  }
  if (spread >= lim) return { qm: "Non-QM", cls: "bad", why: `APR is ${ovr(spread)} APOR, at or above the General QM limit of ${lim}% for this loan amount.` };
  if (spread >= 1.5) return { qm: "QM Rebuttable Presumption", cls: "mid", why: `General QM. APR is ${ovr(spread)} APOR: 1.5% or more, but under the ${lim}% limit.` };
  return { qm: "QM Safe Harbor", cls: "good", why: `General QM. APR is ${ovr(spread)} APOR, under 1.5%.` };
}
const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

export interface Compliance {
  r: number; apr: number; apor: number; spread: number; pf: PointsAndFees; hpml: boolean; hpmlT: number; jumbo: boolean;
  hoepa: boolean; hoepaRate: boolean; qm: string; cls: QmCls; why: string; qmLimit: number; year: number;
}
/** All tests at rate `r` (default: the loan's note rate). `year` picks the threshold table (consummation year). */
export function compliance(l: Loan, c: PricingConfig, r = l.rate, year = new Date().getFullYear()): Compliance {
  const pf = pointsAndFees(l, c, r, year), apr = aprAt(l, c, r), apor = aporFor(l, c), spread = apr - apor;
  const jumbo = /Jumbo/.test(l.program), hpmlT = jumbo ? 2.5 : 1.5;
  const hoepaRate = spread > 6.5, q = qmStatus(l, c, pf, apr, year);
  return { r, apr, apor, spread, pf, hpml: spread >= hpmlT, hpmlT, jumbo, hoepa: hoepaRate || !pf.passHOEPA, hoepaRate, ...q,
    qmLimit: qmSpreadLimit(thresholdsFor(year), l.amount), year: pf.year };
}
/** Number of hard failures (QM points and fees, HOEPA) for the menu badge. */
export const complianceFails = (x: Compliance) => (x.hoepa ? 1 : 0) + (x.pf.passQM ? 0 : 1);
