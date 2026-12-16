/**
 * Uniform Residential Loan Application (Fannie Mae Form 1003, Effective 1/2021): picklists, math,
 * editing rules and field paths. The field-by-field layout and checks are in urlaSchema.ts.
 */
import { ltvBasis as ltvBasis_, type BasisInput, type Txn } from "../pricing/basis";
import type {
  Loan, Urla, UrlaBorrower, UrlaJob, UrlaPrevJob, UrlaReo, UrlaReoMortgage,
} from "../los/types";
import { S, closedOut } from "./stages";

/* ---------- picklists, worded as on the form ---------- */
export const CITIZENSHIP = ["U.S. Citizen", "Permanent Resident Alien", "Non-Permanent Resident Alien"];
export const CREDIT_TYPE = ["Individual", "Joint"];
export const MARITAL = ["Married", "Separated", "Unmarried"];
export const HOUSING = ["No primary housing expense", "Own", "Rent"];
export const OWNERSHIP = ["Less than 25%", "25% or more"];
export const INCOME_SOURCES = ["Alimony", "Automobile Allowance", "Boarder Income", "Capital Gains", "Child Support", "Disability", "Foster Care",
  "Housing or Parsonage", "Interest and Dividends", "Mortgage Credit Certificate", "Mortgage Differential Payments", "Notes Receivable",
  "Public Assistance", "Retirement (e.g., Pension, IRA)", "Royalty Payments", "Separate Maintenance", "Social Security", "Trust",
  "Unemployment Benefits", "VA Compensation", "Other"];
export const ASSET_TYPES = ["Checking", "Savings", "Money Market", "Certificate of Deposit", "Mutual Fund", "Stocks", "Stock Options", "Bonds",
  "Retirement (e.g., 401k, IRA)", "Bridge Loan Proceeds", "Individual Development Account", "Trust Account", "Cash Value of Life Insurance"];
export const CREDIT_TYPES = ["Earnest Money", "Employer Assistance", "Lot Equity", "Relocation Funds", "Rent Credit", "Sweat Equity", "Trade Equity"];
export const OTHER_ASSET_TYPES = ["Proceeds from Real Estate Property to be sold on or before closing", "Proceeds from Sale of Non-Real Estate Asset",
  "Secured Borrowed Funds", "Unsecured Borrowed Funds", "Other"];
export const LIAB_TYPES = ["Revolving", "Installment", "Open 30-Day", "Lease", "Other"];
export const OTHER_LIAB_TYPES = ["Alimony", "Child Support", "Separate Maintenance", "Job Related Expenses", "Other"];
export const REO_STATUS = ["Sold", "Pending Sale", "Retained"];
export const REO_OCCUPANCY = ["Investment", "Primary Residence", "Second Home", "Other"];
export const MORTGAGE_TYPES = ["Conventional", "FHA", "VA", "USDA-RD", "Other"];
export const OCCUPANCY = ["Primary Residence", "Second Home", "Investment Property", "FHA Secondary Residence"];
export const LIEN = ["First Lien", "Subordinate Lien"];
export const GIFT_TYPES = ["Cash Gift", "Gift of Equity", "Grant"];
export const GIFT_DEPOSITED = ["Deposited", "Not Deposited"];
export const GIFT_SOURCES = ["Community Nonprofit", "Employer", "Federal Agency", "Local Agency", "Lender", "Other", "Relative", "Religious Nonprofit", "State Agency", "Unmarried Partner"];
export const A1_TYPE = ["Primary residence (PR)", "FHA secondary residence (SR)", "Second home (SH)", "Investment property (IP)"];
export const A1_TITLE = ["By yourself (S)", "Jointly with your spouse (SP)", "Jointly with another person (O)"];
export const UNMARRIED_TYPES = ["Civil Union", "Domestic Partnership", "Registered Reciprocal Beneficiary Relationship", "Other"];
export const SEX = ["Female", "Male", "I do not wish to provide this information"];
export const DEMO_METHOD = ["Face-to-Face Interview (includes Electronic Media w/ Video Component)", "Telephone Interview", "Fax or Mail", "Email or Internet"];
export const CONSTRUCTION_CLOSING = ["Single-Closing", "Two-Closing"];
export const REFI_TYPE = ["No Cash Out", "Limited Cash Out", "Cash Out"];
export const REFI_PROGRAM = ["Full Documentation", "Interest Rate Reduction", "Streamlined without Appraisal", "Other"];
export const PROJECT_TYPE = ["Condominium", "Cooperative", "Planned Unit Development (PUD)", "Property is not located in a project"];
export const ESTATE = ["Fee Simple", "Leasehold"];
export const TITLE_MANNER = ["Sole Ownership", "Life Estate", "Tenancy in Common", "Joint Tenancy with Right of Survivorship", "Tenancy by the Entirety", "Other"];
export const INDIAN_LAND = ["Not applicable", "Fee Simple On a Reservation", "Individual Trust Land (Allotted/Restricted)", "Tribal Trust Land On a Reservation",
  "Tribal Trust Land Off Reservation", "Alaska Native Corporation Land"];
export const AMORTIZATION = ["Fixed Rate", "Adjustable Rate", "Other"];
export const STATES = ["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY","PR","GU","VI","AS","MP"];

export interface DeclQ { k: string; s: "5a" | "5b"; q: string; expectYes?: boolean }
export const DECLARATIONS: DeclQ[] = [
  { k: "A", s: "5a", q: "Will you occupy the property as your primary residence?", expectYes: true },
  { k: "A1", s: "5a", q: "If YES, have you had an ownership interest in another property in the last three years?", expectYes: true },
  { k: "B", s: "5a", q: "If this is a Purchase Transaction: Do you have a family relationship or business affiliation with the seller of the property?" },
  { k: "C", s: "5a", q: "Are you borrowing any money for this real estate transaction (e.g., money for your closing costs or down payment) or obtaining any money from another party, such as the seller or realtor, that you have not disclosed on this loan application?" },
  { k: "D1", s: "5a", q: "Have you or will you be applying for a mortgage loan on another property (not the property securing this loan) on or before closing this transaction that is not disclosed on this loan application?" },
  { k: "D2", s: "5a", q: "Have you or will you be applying for any new credit (e.g., installment loan, credit card, etc.) on or before closing this loan that is not disclosed on this application?" },
  { k: "E", s: "5a", q: "Will this property be subject to a lien that could take priority over the first mortgage lien, such as a clean energy lien paid through your property taxes (e.g., the Property Assessed Clean Energy Program)?" },
  { k: "F", s: "5b", q: "Are you a co-signer or guarantor on any debt or loan that is not disclosed on this application?" },
  { k: "G", s: "5b", q: "Are there any outstanding judgments against you?" },
  { k: "H", s: "5b", q: "Are you currently delinquent or in default on a Federal debt?" },
  { k: "I", s: "5b", q: "Are you a party to a lawsuit in which you potentially have any personal financial liability?" },
  { k: "J", s: "5b", q: "Have you conveyed title to any property in lieu of foreclosure in the past 7 years?" },
  { k: "K", s: "5b", q: "Within the past 7 years, have you completed a pre-foreclosure sale or short sale, whereby the property was sold to a third party and the Lender agreed to accept less than the outstanding mortgage balance due?" },
  { k: "L", s: "5b", q: "Have you had property foreclosed upon in the last 7 years?" },
  { k: "M", s: "5b", q: "Have you declared bankruptcy within the past 7 years?" },
];

/* ---------- numbers ---------- */
export const num = (v: string | undefined): number => {
  const n = parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, ""));
  return isNaN(n) ? 0 : n;
};
export const pmt = (amount: number, ratePct: number, years: number) => {
  const i = ratePct / 100 / 12, n = years * 12;
  return i ? (amount * i) / (1 - Math.pow(1 + i, -n)) : amount / n;
};
export const termYears = (l: Loan) => (/15-yr/.test(l.program) ? 15 : /20-yr/.test(l.program) ? 20 : 30);
export const mortgageType = (l: Loan) =>
  /^FHA/.test(l.program) ? "FHA" : /^VA/.test(l.program) ? "VA" : /^USDA/.test(l.program) ? "USDA-RD" : /Non-QM/.test(l.program) ? "Other" : "Conventional";
const FIN_PCT: Record<string, number> = { FHA: 0.0175, VA: 0.0215, "USDA-RD": 0.01 };

export const jobIncome = (j: UrlaJob) =>
  j.selfEmployed && j.ownership === "25% or more"
    ? num(j.incomeLoss)
    : num(j.base) + num(j.overtime) + num(j.bonus) + num(j.commission) + num(j.military) + num(j.other);
export const borrowerIncome = (b: UrlaBorrower) =>
  (b.jobsDna ? 0 : b.jobs.reduce((s, j) => s + jobIncome(j), 0)) + (b.otherIncomeDna ? 0 : b.otherIncome.reduce((s, x) => s + num(x.amount), 0));

/** Lender's net rental calculation for a property owned (75% of rent, less its payments). Sold or pending sale: 0. */
export function reoNet(r: UrlaReo, isSubject: boolean): number {
  if (isSubject || r.status !== "Retained") return 0;
  const pay = r.mortgages.filter((m) => !m.payoff).reduce((s, m) => s + num(m.payment), 0) + num(r.expenses);
  return num(r.rent) > 0 ? num(r.rent) * 0.75 - pay : -pay;
}
const isSubjectReo = (l: Loan, i: number) => l.purpose === "Refinance" && i === 0; // form: list the property being refinanced first

export interface UrlaNumbers {
  income: number; rentalIncome: number; subjectRental: number;
  pi: number; subordinatePI: number; hoi: number; supplementalIns: number; taxes: number; mi: number; miEstimated: boolean; dues: number; other: number;
  housing: number; debts: number; reoDebts: number; front: number; back: number;
  value: number; sales: number; ltvBasis: number; ltv: number; cltv: number;
  liquid: number; retirement: number;
  // L4
  A: number; B: number; C: number; D: number; E: number; F: number; G: number; H: number;
  I: number; finMI: number; J: number; K: number; L: number; M: number; N: number; cash: number;
}

/** Standard, renovation or construction-to-permanent (1003 L1 transaction detail). */
export const txnOf = (l: Loan): Txn => (l.urla.l1.construction ? "Construction" : l.urla.l1.renovation ? "Renovation" : "Standard");
/** The figures the LTV basis is built from, read from the 1003. */
export function basisInputOf(l: Loan): BasisInput {
  const u = l.urla, purchase = l.purpose === "Purchase";
  return { purchase, txn: txnOf(l), value: num(u.property.value), sales: purchase ? num(u.property.salesPrice) : 0,
    reno: num(u.l4.improvements), lot: num(u.l1.lotCost), build: num(u.l1.constructionCosts) };
}

export function urlaNumbers(l: Loan): UrlaNumbers {
  const u = l.urla, purchase = l.purpose === "Purchase", type = mortgageType(l);
  const reoNets = u.reoDna ? [] : u.reo.map((r, i) => reoNet(r, isSubjectReo(l, i)));
  const rentalIncome = reoNets.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const reoDebts = -reoNets.filter((x) => x < 0).reduce((s, x) => s + x, 0);
  const units = num(u.property.units);
  const subjectRental = purchase && !u.rentalDna && (units >= 2 || u.property.occupancy === "Investment Property") ? num(u.expectedRent) * 0.75 : 0;
  const income = u.borrowers.reduce((s, b) => s + borrowerIncome(b), 0) + rentalIncome + subjectRental;

  const value = num(u.property.value), sales = purchase ? num(u.property.salesPrice) : 0;
  const { basis: ltvBasis } = ltvBasis_(basisInputOf(l));
  const J = u.newMortgagesDna ? 0 : u.newMortgages.reduce((s, m) => s + num(m.amount), 0);
  const ltv = ltvBasis ? l.amount / ltvBasis : 0, cltv = ltvBasis ? (l.amount + J) / ltvBasis : 0;

  const pi = pmt(l.amount, l.rate, termYears(l));
  const subordinatePI = u.newMortgagesDna ? 0 : u.newMortgages.reduce((s, m) => s + num(m.payment), 0);
  const mi = type === "FHA" ? (l.amount * 0.0055) / 12 : type === "Conventional" && ltv > 0.8 && !/Jumbo/.test(l.program) ? (l.amount * 0.004) / 12 : 0;
  const hoi = num(u.l3.hoi), supplementalIns = num(u.l3.supplementalIns), taxes = num(u.l3.taxes), dues = num(u.l3.dues), other = num(u.l3.otherPayment);
  const housing = pi + subordinatePI + hoi + supplementalIns + taxes + mi + dues + other;

  const debts = (u.liabilitiesDna ? 0 : u.liabilities.filter((x) => !x.payoff).reduce((s, x) => s + num(x.payment), 0))
    + (u.otherLiabilitiesDna ? 0 : u.otherLiabilities.reduce((s, x) => s + num(x.payment), 0)) + reoDebts;

  const isRetire = (t: string) => /^Retirement/.test(t);
  const liquid = (u.assetsDna ? 0 : u.assets.filter((a) => !isRetire(a.type)).reduce((s, a) => s + num(a.value), 0))
    + (u.otherAssetsDna ? 0 : u.otherAssets.filter((a) => !CREDIT_TYPES.includes(a.type)).reduce((s, a) => s + num(a.value), 0))
    + (u.giftsDna ? 0 : u.gifts.filter((g) => g.type !== "Gift of Equity" && g.deposited === "Not Deposited").reduce((s, g) => s + num(g.value), 0));
  const retirement = u.assetsDna ? 0 : u.assets.filter((a) => isRetire(a.type)).reduce((s, a) => s + num(a.value), 0);

  // L4: Qualifying the Borrower, minimum required funds or cash back
  const A = sales, B = num(u.l4.improvements), C = num(u.l4.land), D = purchase ? 0 : num(u.l4.payoffMortgages);
  const E = (u.liabilitiesDna ? 0 : u.liabilities.filter((x) => x.payoff).reduce((s, x) => s + num(x.balance), 0))
    + (u.reoDna ? 0 : u.reo.flatMap((r, i) => (isSubjectReo(l, i) ? [] : r.mortgages)).filter((m) => m.payoff).reduce((s, m) => s + num(m.balance), 0));
  const F = num(u.l4.closingCosts), G = num(u.l4.discountPoints);
  const H = A + B + C + D + E + F + G;
  const I = l.amount, finMI = Math.round(l.amount * (FIN_PCT[type] ?? 0));
  const K = I + finMI + J;
  const L = num(u.l4.sellerCredits);
  const M = (u.otherAssetsDna ? 0 : u.otherAssets.filter((a) => CREDIT_TYPES.includes(a.type)).reduce((s, a) => s + num(a.value), 0))
    + (u.giftsDna ? 0 : u.gifts.filter((g) => g.type === "Gift of Equity").reduce((s, g) => s + num(g.value), 0));
  const N = L + M;
  return {
    income, rentalIncome, subjectRental, pi, subordinatePI, hoi, supplementalIns, taxes, mi, miEstimated: mi > 0, dues, other,
    housing, debts, reoDebts, front: income ? housing / income : 0, back: income ? (housing + debts) / income : 0,
    value, sales, ltvBasis, ltv, cltv, liquid, retirement,
    A, B, C, D, E, F, G, H, I, finMI, J, K, L, M, N, cash: H - K - N,
  };
}

/* ---------- editing rules ---------- */
/** The 1003 can be edited until Clear to Close, and never on a withdrawn, denied or cancelled loan. */
export function urlaLockedReason(l: Loan): string | null {
  if (closedOut(l)) return `This loan is ${l.side!.type.toLowerCase()}. The application can't be changed.`;
  if (l.stage >= S.CTC) return "The loan is clear to close. Ask your account executive to change the application.";
  return null;
}
export const afterSubmission = (l: Loan) => l.stage >= S.UW;

/* ---------- field paths ("borrowers.0.current.zip", "reo.1.mortgages.0.payoff") ---------- */
type Leaf = string | boolean;
export function getAt(u: Urla, path: string): unknown {
  let cur: unknown = u;
  for (const k of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}
export function getPath(u: Urla, path: string): Leaf | undefined {
  const v = getAt(u, path);
  return typeof v === "string" || typeof v === "boolean" ? v : undefined;
}
/** Returns a copy with one field changed. Throws if the path isn't an existing field of the same kind. */
export function setPath(u: Urla, path: string, value: Leaf): Urla {
  const before = getPath(u, path);
  if (before === undefined || typeof before !== typeof value) throw new Error(`Not an editable field: ${path}`);
  const out: Urla = structuredClone(u);
  const keys = path.split(".");
  let cur = out as unknown as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
  cur[keys.at(-1)!] = value;
  return out;
}

/* ---------- blank rows, for "Add" buttons ---------- */
const addr = () => ({ street: "", unit: "", city: "", state: "", zip: "", country: "USA" });
export const blankJob = (): UrlaJob => ({ employer: "", phone: "", ...addr(), position: "", startDate: "", lineYears: "", lineMonths: "",
  partyToTransaction: false, selfEmployed: false, ownership: "", incomeLoss: "", base: "", overtime: "", bonus: "", commission: "", military: "", other: "" });
export const blankPrevJob = (): UrlaPrevJob => ({ employer: "", ...addr(), position: "", startDate: "", endDate: "", selfEmployed: false, income: "" });
export const blankReoMortgage = (): UrlaReoMortgage => ({ creditor: "", account: "", payment: "", balance: "", payoff: false, type: "", creditLimit: "" });
export const blankDecl = (): Record<string, string> => Object.fromEntries([...DECLARATIONS.map((q) => q.k), "A1type", "A1title", "Camount"].map((k) => [k, ""]));
export function blankBorrower(): UrlaBorrower {
  return {
    first: "", middle: "", last: "", suffix: "", ssnLast4: "", alternateNames: "", dob: "", citizenship: "", creditType: "Joint", jointInitials: "",
    marital: "", dependentsCount: "", dependentsAges: "", homePhone: "", cellPhone: "", workPhone: "", workExt: "", email: "",
    current: { ...addr(), years: "", months: "", housing: "", rent: "" }, formerDna: false, former: { ...addr(), years: "", months: "", housing: "", rent: "" },
    mailingDna: true, mailing: addr(), unmarried: { relationship: "", type: "", explain: "", state: "" },
    jobsDna: false, jobs: [blankJob()], prevJobsDna: false, prevJobs: [], otherIncomeDna: true, otherIncome: [],
    decl: blankDecl(), bankruptcy: { ch7: false, ch11: false, ch12: false, ch13: false }, ack: { signed: false, date: "" },
    military: { served: "", active: false, activeExpires: "", retired: false, reserve: false, survivingSpouse: false },
    demo: { hispanic: false, mexican: false, puertoRican: false, cuban: false, otherHispanic: false, otherHispanicText: "", notHispanic: false, ethnicityDecline: false,
      amIndian: false, amIndianTribe: "", asian: false, asianIndian: false, chinese: false, filipino: false, japanese: false, korean: false, vietnamese: false,
      otherAsian: false, otherAsianText: "", black: false, pacific: false, nativeHawaiian: false, guamanian: false, samoan: false, otherPacific: false,
      otherPacificText: "", white: false, raceDecline: false, sex: "", method: "", visualEthnicity: "", visualSex: "", visualRace: "" },
  };
}

/** Lists that can grow or shrink, with their blank row and size limit. */
export const LISTS: { re: RegExp; blank: () => unknown; max: number; noun: string; minKeep?: number }[] = [
  { re: /^borrowers$/, blank: blankBorrower, max: 4, noun: "borrower", minKeep: 1 },
  { re: /^borrowers\.\d+\.jobs$/, blank: blankJob, max: 6, noun: "employer" },
  { re: /^borrowers\.\d+\.prevJobs$/, blank: blankPrevJob, max: 6, noun: "previous employer" },
  { re: /^borrowers\.\d+\.otherIncome$/, blank: () => ({ source: "", amount: "" }), max: 12, noun: "income source" },
  { re: /^assets$/, blank: () => ({ owner: "", type: "Checking", institution: "", account: "", value: "" }), max: 25, noun: "account" },
  { re: /^otherAssets$/, blank: () => ({ owner: "", type: "", value: "" }), max: 25, noun: "asset or credit" },
  { re: /^liabilities$/, blank: () => ({ owner: "", type: "Revolving", creditor: "", account: "", balance: "", payoff: false, payment: "" }), max: 40, noun: "liability" },
  { re: /^otherLiabilities$/, blank: () => ({ owner: "", type: "", payment: "" }), max: 12, noun: "liability or expense" },
  { re: /^reo$/, blank: (): UrlaReo => ({ owner: "", ...addr(), value: "", status: "", occupancy: "", expenses: "", rent: "", mortgages: [] }), max: 20, noun: "property" },
  { re: /^reo\.\d+\.mortgages$/, blank: blankReoMortgage, max: 4, noun: "mortgage" },
  { re: /^newMortgages$/, blank: () => ({ creditor: "", lien: "Subordinate Lien", payment: "", amount: "", creditLimit: "" }), max: 4, noun: "new mortgage" },
  { re: /^gifts$/, blank: () => ({ type: "", deposited: "", source: "", value: "" }), max: 10, noun: "gift or grant" },
];
export const listDef = (path: string) => LISTS.find((x) => x.re.test(path));
export const fullName = (b: UrlaBorrower) => [b.first, b.middle, b.last, b.suffix].filter(Boolean).join(" ");
export const shortName = (b: UrlaBorrower, i: number) => `${b.first} ${b.last}`.trim() || `Borrower ${i + 1}`;
