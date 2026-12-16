/**
 * Fees: the closing-cost catalog, service providers, and TRID tolerance (Reg Z 1026.19(e)(3)).
 * Pure functions: loan (+ settings) in, answer out. Amounts and providers are sample data.
 */
import type { Loan, LoanFee, FeeSection, FeeTol, FeePayer } from "../los/types";
import { num } from "./urla";

export const LENDER_NAME = "Cobalt Ridge Wholesale";
export const SECNAME: Record<FeeSection, string> = {
  A: "A. Origination charges", B: "B. Services you cannot shop for", C: "C. Services you can shop for",
  E: "E. Taxes and other government fees", F: "F. Prepaids", G: "G. Initial escrow payment at closing", H: "H. Other",
};
export const SECTIONS = Object.keys(SECNAME) as FeeSection[];
export const SEC_TOL: Record<FeeSection, FeeTol> = { A: "0%", B: "0%", C: "10%", E: "10%", F: "No limit", G: "No limit", H: "No limit" };
export const PAYERS: FeePayer[] = ["Borrower", "Seller", "Lender", "Other"];

/** Sample service providers by category (all invented). */
export const PROV: Record<string, string[]> = {
  lender: [LENDER_NAME + " (lender)"],
  amc: ["Clearview Appraisal Management", "Summit Valuation Services", "Prairie AMC"],
  credit: ["Tri-State Credit Services", "Meridian Credit Reports"],
  flood: ["FloodCheck National", "Coastline Flood Certs"],
  tax: ["Keystone Tax Service"],
  verif: ["WorkVerify Inc.", "Tri-State Credit Services"],
  title: ["Lakeview Title Co.", "Prairie Abstract & Title", "Keystone Escrow & Title", "First Harbor Settlement Services"],
  survey: ["Midwest Land Surveyors", "Precision Survey Group"],
  pest: ["Guardian Pest Inspections", "Heartland Termite & Pest"],
  attorney: ["Morgan & Reyes Real Estate Law"],
  gov: ["County Recorder", "State Department of Revenue"],
  ins: ["Heartland Home Insurance", "North Shore Mutual", "Great Lakes Flood Insurance"],
  escrow: ["Escrow account"],
  hoa: ["Homeowners association"],
  other: ["Seller", "Real estate brokerage", "Home warranty company"],
};
export const ALL_PROVIDERS = [...new Set(Object.values(PROV).flat())];

/** The lender's written list of providers the borrower may shop from (Section C): approved title companies plus survey, pest and attorney. */
export function writtenList(approvedTitle: string[]): Set<string> {
  return new Set([...approvedTitle, ...PROV.survey, ...PROV.pest, ...PROV.attorney]);
}

type Basis = { amount: number; value: number; hoi: number; taxes: number; rate: number };
export interface CatalogFee { sec: FeeSection; name: string; cat: string; amt: number | ((v: Basis) => number); tol: FeeTol }
const c = (sec: FeeSection, name: string, cat: string, amt: CatalogFee["amt"], tol: FeeTol): CatalogFee => ({ sec, name, cat, amt, tol });

export const FEE_CATALOG: CatalogFee[] = [
  c("A", "Application fee", "lender", 395, "0%"), c("A", "Underwriting fee", "lender", 1195, "0%"), c("A", "Processing fee", "lender", 595, "0%"),
  c("A", "Origination fee (1.000% of loan amount)", "lender", (v) => v.amount * 0.01, "0%"), c("A", "Discount points", "lender", (v) => v.amount * 0.0025, "0%"),
  c("A", "Commitment fee", "lender", 250, "0%"), c("A", "Rate lock extension fee", "lender", (v) => v.amount * 0.00125, "0%"),
  c("A", "Document preparation fee", "lender", 150, "0%"), c("A", "Admin fee", "lender", 295, "0%"),
  c("B", "Appraisal fee", "amc", 650, "0%"), c("B", "Appraisal desk review", "amc", 150, "0%"), c("B", "Appraisal re-inspection (1004D)", "amc", 175, "0%"),
  c("B", "Second appraisal", "amc", 650, "0%"), c("B", "Credit report fee", "credit", 85, "0%"), c("B", "Credit supplement", "credit", 25, "0%"),
  c("B", "Flood certification", "flood", 12, "0%"), c("B", "Tax service fee", "tax", 85, "0%"), c("B", "MERS registration fee", "lender", 24.95, "0%"),
  c("B", "Verification of employment", "verif", 65, "0%"), c("B", "IRS tax transcript (4506-C)", "verif", 50, "0%"),
  c("C", "Title: lender's title policy", "title", (v) => v.amount * 0.0028, "10%"), c("C", "Title: settlement fee", "title", 650, "10%"),
  c("C", "Title: closing protection letter", "title", 75, "10%"), c("C", "Title: endorsements", "title", 175, "10%"), c("C", "Title: search and exam", "title", 300, "10%"),
  c("C", "Title: courier fee", "title", 50, "10%"), c("C", "Title: notary fee", "title", 150, "10%"), c("C", "Title: wire fee", "title", 35, "10%"),
  c("C", "Title: e-recording fee", "title", 15, "10%"), c("C", "Title: tax certificate", "title", 60, "10%"), c("C", "Survey fee", "survey", 450, "10%"),
  c("C", "Pest inspection", "pest", 125, "10%"), c("C", "Attorney fee", "attorney", 500, "10%"), c("C", "Condo questionnaire", "title", 250, "10%"),
  c("E", "Recording fee: deed", "gov", 125, "10%"), c("E", "Recording fee: mortgage", "gov", 125, "10%"), c("E", "Recording fee: release", "gov", 60, "10%"),
  c("E", "Transfer tax: county", "gov", (v) => v.value * 0.0005, "0%"), c("E", "Transfer tax: state", "gov", (v) => v.value * 0.001, "0%"), c("E", "Mortgage tax", "gov", (v) => v.amount * 0.001, "0%"),
  c("F", "Homeowners insurance premium (12 mo.)", "ins", (v) => v.hoi * 12, "No limit"), c("F", "Flood insurance premium (12 mo.)", "ins", 900, "No limit"),
  c("F", "Mortgage insurance premium (prepaid)", "lender", (v) => v.amount * 0.004, "No limit"),
  c("F", "Property taxes (due at closing)", "gov", (v) => v.taxes * 3, "No limit"),
  c("G", "Homeowners insurance (escrow)", "escrow", (v) => v.hoi * 2, "No limit"), c("G", "Property taxes (escrow)", "escrow", (v) => v.taxes * 6, "No limit"),
  c("G", "Flood insurance (escrow)", "escrow", 150, "No limit"), c("G", "Mortgage insurance (escrow)", "escrow", (v) => (v.amount * 0.004) / 6, "No limit"),
  c("G", "Aggregate adjustment", "escrow", -125, "No limit"),
  c("H", "HOA transfer fee", "hoa", 250, "No limit"), c("H", "HOA dues (prorated)", "hoa", 180, "No limit"), c("H", "Home warranty", "other", 550, "No limit"),
  c("H", "Home inspection", "other", 450, "No limit"), c("H", "Title: owner's title policy (optional)", "title", (v) => v.value * 0.003, "No limit"),
  c("H", "Real estate commission", "other", (v) => v.value * 0.03, "No limit"),
];

const r2 = (n: number) => Math.round(n * 100) / 100;
const basis = (l: Loan): Basis => ({ amount: l.amount, value: num(l.urla.property.value), hoi: num(l.urla.l3.hoi), taxes: num(l.urla.l3.taxes), rate: l.rate });
export const catalogAmount = (l: Loan, f: CatalogFee) => r2(typeof f.amt === "function" ? f.amt(basis(l)) : f.amt);

/** The Loan Estimate has gone out once the loan reaches "Loan Disclosed". From then on, the disclosed amounts are the baseline for tolerance. */
export const disclosed = (l: Loan) => l.stage >= 2;

export function defaultProvider(l: Loan, cat: string): string {
  if (cat === "title") return l.req.titleCompany || PROV.title[0];
  const list = PROV[cat] ?? [];
  if (!list.length) return "";
  let h = 0; for (const ch of l.id + cat) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/** A new fee from the catalog, ready for the addFee action. */
export function feeFromCatalog(l: Loan, name: string): Omit<LoanFee, "id" | "le"> | null {
  const f = FEE_CATALOG.find((x) => x.name === name);
  if (!f) return null;
  return { sec: f.sec, name: f.name, amount: catalogAmount(l, f), paidBy: "Borrower", provider: defaultProvider(l, f.cat), affiliate: false, cat: f.cat, tol: f.tol };
}

/** Tolerance that actually applies: a shoppable (Section C) service from a provider the borrower found on their own has no limit. */
export function tolOf(f: LoanFee, list: Set<string>): FeeTol {
  return f.sec === "C" && f.tol === "10%" && !list.has(f.provider.trim()) ? "No limit" : f.tol;
}
export const offList = (f: LoanFee, list: Set<string>) => f.sec === "C" && f.tol === "10%" && !list.has(f.provider.trim());

export interface Tolerance { zero: number; ten: number; tenLE: number; tenCur: number; tenLimit: number; total: number; zeroItems: { name: string; over: number }[] }
/**
 * Tolerance cure: 0% bucket = each borrower-paid increase over the Loan Estimate (a fee added after the LE counts in full).
 * 10% bucket = the sum of borrower-paid 10% fees may grow up to 10% over what was disclosed. Only borrower-paid fees count.
 */
export function tolerance(l: Loan, list: Set<string>): Tolerance {
  const bp = l.fees.filter((f) => f.paidBy === "Borrower");
  const zeroItems = bp.filter((f) => tolOf(f, list) === "0%").map((f) => ({ name: f.name, over: r2(Math.max(0, f.amount - (f.le ?? 0))) })).filter((x) => x.over > 0);
  const zero = r2(zeroItems.reduce((s, x) => s + x.over, 0));
  const tens = bp.filter((f) => tolOf(f, list) === "10%");
  const tenLE = r2(tens.reduce((s, f) => s + (f.le ?? 0), 0)), tenCur = r2(tens.reduce((s, f) => s + f.amount, 0));
  const tenLimit = r2(tenLE * 1.1), ten = r2(Math.max(0, tenCur - tenLimit));
  return { zero, ten, tenLE, tenCur, tenLimit, total: r2(zero + ten), zeroItems };
}

export function feeTotals(l: Loan) {
  const sum = (fs: LoanFee[]) => r2(fs.reduce((s, f) => s + f.amount, 0));
  return {
    all: sum(l.fees), borrower: sum(l.fees.filter((f) => f.paidBy === "Borrower")), seller: sum(l.fees.filter((f) => f.paidBy === "Seller")),
    le: r2(l.fees.reduce((s, f) => s + (f.le ?? 0), 0)),
    bySec: Object.fromEntries(SECTIONS.map((s) => [s, sum(l.fees.filter((f) => f.sec === s))])) as Record<FeeSection, number>,
  };
}

/** Sample closing costs for a synthetic loan. `le` is the Loan Estimate amount (same as current until something changes). */
export function sampleFees(l: Loan, withOrigination = false): LoanFee[] {
  const hoi = num(l.urla.l3.hoi), taxes = num(l.urla.l3.taxes);
  const mk = (name: string, provider?: string): LoanFee => {
    const f = FEE_CATALOG.find((x) => x.name === name)!, amount = catalogAmount(l, f);
    return { id: `${f.sec}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "")}`, sec: f.sec, name, amount, le: amount, paidBy: "Borrower",
      provider: provider ?? defaultProvider(l, f.cat), affiliate: false, cat: f.cat, tol: f.tol };
  };
  return [
    mk("Underwriting fee"), mk("Processing fee"),
    ...(withOrigination ? [mk("Origination fee (1.000% of loan amount)")] : []),
    mk("Appraisal fee"), mk("Credit report fee"), mk("Flood certification"), mk("Tax service fee"), mk("MERS registration fee"),
    mk("Title: lender's title policy"), mk("Title: settlement fee"), mk("Title: closing protection letter"),
    mk("Recording fee: mortgage"),
    ...(hoi ? [mk("Homeowners insurance premium (12 mo.)")] : []),
    ...(hoi ? [mk("Homeowners insurance (escrow)")] : []),
    ...(taxes ? [mk("Property taxes (escrow)")] : []),
  ];
}
