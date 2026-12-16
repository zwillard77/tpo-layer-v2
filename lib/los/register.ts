/**
 * Starting (registering) a new loan. Pure: a draft in, a Loan out.
 * In the sandbox the loan gets a synthetic SBX- number; the real build creates the loan in Encompass
 * (Loan API, with the lender's loan template) and reads back the loan number Encompass assigns.
 */
import type { Channel, Loan, Purpose, Urla, UrlaBorrower } from "./types";
import { blankBorrower } from "../domain/urla";
import { PRODUCTS } from "../pricing/products";
import { sampleFees } from "../domain/fees";

export interface NewLoanDraft {
  source: "MISMO 3.4" | "Manual";
  fileName?: string;
  channel: Channel;
  purpose: Purpose;
  productId: string;
  amount: number;
  rate: number;          // 0 = not picked yet (floating; pick on the Pricing screen)
  loanOfficer: string;
  closing?: string;      // estimated closing date, YYYY-MM-DD
  fico?: number;         // representative score, if the import carried one
  urla: Urla;
  notes: string[];       // what the import did and didn't bring over
}

const addr = () => ({ street: "", unit: "", city: "", state: "", zip: "", country: "USA" });
export function blankUrla(): Urla {
  return {
    lenderLoanNo: "", agencyCaseNo: "", borrowers: [blankBorrower()],
    assetsDna: false, assets: [], otherAssetsDna: true, otherAssets: [], liabilitiesDna: false, liabilities: [], otherLiabilitiesDna: true, otherLiabilities: [],
    reoDna: true, reo: [],
    property: { ...addr(), county: "", units: "1", value: "", salesPrice: "", occupancy: "Primary Residence", mixedUse: "No", manufactured: "No", purposeOther: "" },
    newMortgagesDna: true, newMortgages: [], rentalDna: true, expectedRent: "", giftsDna: true, gifts: [],
    originator: { orgName: "", orgAddress: "", orgNmls: "", orgLicense: "", name: "", nmls: "", license: "", email: "", phone: "", signed: false, date: "" },
    l1: { communityBorrower: false, communityProperty: false, contractForDeed: false, renovation: false, construction: false, constructionClosing: "", constructionCosts: "", lotAcquired: "", lotCost: "",
      refiType: "", refiProgram: "", refiProgramOther: "", energyImprovement: false, energyLien: false, projectType: "Property is not located in a project" },
    l2: { titleNames: "", titleCurrentNames: "", estate: "Fee Simple", leaseholdExpires: "", manner: "", mannerOther: "", trustInterVivos: false, trustLand: false, indianLand: "Not applicable" },
    l3: { lien: "First Lien", amortization: "Fixed Rate", armInitial: "", armSubsequent: "", amortOther: "", balloon: false, balloonTerm: "", interestOnly: false, ioTerm: "", negAm: false, prepay: false, prepayTerm: "",
      buydown: false, buydownRate: "", featureOther: false, featureOtherText: "", hoi: "", supplementalIns: "", taxes: "", dues: "", otherPayment: "" },
    l4: { improvements: "", land: "", payoffMortgages: "", closingCosts: "", discountPoints: "", sellerCredits: "" },
    continuation: "",
  };
}

export const borrowerLabel = (bs: UrlaBorrower[]) => {
  const named = bs.filter((b) => b.first || b.last);
  if (named.length === 2 && named[0].last === named[1].last) return `${named[0].first} & ${named[1].first} ${named[0].last}`.trim();
  return named.map((b) => `${b.first} ${b.last}`.trim()).join(" & ") || "New borrower";
};
const n = (s: string) => Number(String(s).replace(/[$,\s]/g, "")) || 0;

/** Problems that stop registration (plain English), or [] if it can register. */
export function draftProblems(d: NewLoanDraft): string[] {
  const out: string[] = [], b0 = d.urla.borrowers[0], p = d.urla.property;
  if (!b0 || !b0.first.trim() || !b0.last.trim()) out.push("Enter the borrower's first and last name.");
  if (!PRODUCTS.some((x) => x.id === d.productId)) out.push("Pick a product.");
  if (!(d.amount >= 10000 && d.amount <= 5_000_000)) out.push("Enter a loan amount between $10,000 and $5,000,000.");
  if (d.rate && !(d.rate >= 1 && d.rate <= 15)) out.push("Enter a note rate between 1% and 15%, or leave it blank.");
  if (!/^[A-Z]{2}$/.test(p.state.trim().toUpperCase())) out.push("Enter the property state (two letters).");
  if (!(n(p.value) > 0)) out.push(d.purpose === "Purchase" ? "Enter the property value (or sales price)." : "Enter the estimated property value.");
  if (d.purpose === "Purchase" && !(n(p.salesPrice) > 0)) out.push("Enter the sales price.");
  if (n(p.value) > 0 && d.amount > n(p.value) * 1.05) out.push("The loan amount is more than the property value. Check both.");
  if (!d.loanOfficer.trim()) out.push("Enter the loan officer.");
  if (d.closing && !/^\d{4}-\d{2}-\d{2}$/.test(d.closing)) out.push("Enter the estimated closing date as a date.");
  return out;
}

/** The next sandbox loan number: SBX-27xxxx, counting the loans already registered in this browser. */
export const nextLoanId = (existing: string[]) => {
  let k = 270001; while (existing.includes(`SBX-${k}`)) k++;
  return `SBX-${k}`;
};

/** Build the new loan: stage "Loan Registered", not disclosed, no conditions yet. */
export function buildRegisteredLoan(d: NewLoanDraft, id: string, at: string): Loan {
  const prod = PRODUCTS.find((x) => x.id === d.productId)!, day = at.slice(0, 10);
  const urla: Urla = structuredClone(d.urla);
  urla.property.state = urla.property.state.trim().toUpperCase();
  if (!urla.originator.name) urla.originator.name = d.loanOfficer;
  if (d.purpose !== "Purchase" && !urla.l1.refiType) urla.l1.refiType = "Limited Cash Out";
  const loan: Loan = {
    id, borrower: borrowerLabel(urla.borrowers), channel: d.channel, purpose: d.purpose, program: prod.name,
    amount: Math.round(d.amount), rate: d.rate || prod.par, loanOfficer: d.loanOfficer.trim(),
    stage: 0, stageEntered: [day], closing: d.closing || undefined,
    disclosure: "Not disclosed", conditions: [], activity: [{ at, text: `Loan registered${d.source === "MISMO 3.4" ? ` from MISMO 3.4 file ${d.fileName ?? ""}`.trimEnd() : " (entered by hand)"}` }],
    req: { titleCompany: "", titleStatus: "none", invoices: { appraisal: false, credit: false, title: false }, taxes: false, hoi: false, suspended: "" },
    urla, fees: [], docs: [], packages: [], credit: [], aus: [],
    productId: prod.id, fico: d.fico ?? 0,
    pricing: { lockDays: 30, comp: "LPC", ami100: false, escrowWaived: false, areaLimit: "", fhaAreaLimit: "", vaEligible: prod.type === "VA", usdaEligible: prod.type === "USDA-RD" },
  };
  loan.fees = sampleFees(loan).map((f) => ({ ...f, le: f.amount }));
  return loan;
}
