/**
 * Which documents a package needs for this loan. Pure: loan in, list out.
 * SAMPLE RULES for the sandbox: federal items cite the regulation; state items cover only the sample loans'
 * states (IL, IN, MI, OH, WI). Confirm every rule with compliance or DocMagic before relying on it.
 */
import type { DocPackageKind, Loan, SignMethod } from "../los/types";
import { mortgageType } from "../domain/urla";
import { isND } from "../domain/stages";
import { propTypeOf } from "../pricing/scenario";

export interface DocReq { id: string; name: string; form?: string; sign: SignMethod; why: string; source: string; state?: string }

/** Fannie Mae/Freddie Mac uniform security instruments for the sample states. */
const SECURITY_INSTRUMENT: Record<string, { name: string; form: string }> = {
  IL: { name: "Illinois Mortgage", form: "Form 3014" }, IN: { name: "Indiana Mortgage", form: "Form 3015" },
  MI: { name: "Michigan Mortgage", form: "Form 3023" }, OH: { name: "Ohio Mortgage", form: "Form 3036" }, WI: { name: "Wisconsin Mortgage", form: "Form 3050" },
};
export const SAMPLE_STATES = Object.keys(SECURITY_INSTRUMENT);

export interface LoanFacts { state: string; county: string; purchase: boolean; refi: boolean; cashOut: boolean; primary: boolean; second: boolean; type: string; condo: boolean; pud: boolean; units: number; escrows: boolean; affiliates: boolean; shoppable: boolean; broker: boolean }
export function factsOf(l: Loan): LoanFacts {
  const p = l.urla.property, occ = p.occupancy, prop = propTypeOf(l);
  return {
    state: p.state, county: p.county, purchase: l.purpose === "Purchase", refi: l.purpose !== "Purchase", cashOut: l.urla.l1.refiType === "Cash Out",
    primary: occ === "Primary Residence", second: occ === "Second Home", type: mortgageType(l), condo: prop === "Condo", pud: prop === "PUD", units: Number(p.units) || 1,
    escrows: l.fees.some((f) => f.sec === "G"), affiliates: l.fees.some((f) => f.affiliate), shoppable: l.fees.some((f) => f.sec === "C"), broker: !isND(l),
  };
}

const R = (id: string, name: string, sign: SignMethod, why: string, source: string, extra: Partial<DocReq> = {}): DocReq => ({ id, name, sign, why, source, ...extra });

function stateItems(f: LoanFacts, kind: DocPackageKind): DocReq[] {
  const out: DocReq[] = [], st = f.state;
  if (kind === "Initial disclosures") {
    if (st === "IL") out.push(R("il-cpa", "Illinois Collateral Protection Act notice", "Review only", "Illinois property: notice about insurance the lender may buy if coverage lapses.", "815 ILCS 180", { state: "IL" }));
    if (st === "IL" && /^(Cook|Kane|Peoria|Will)$/.test(f.county)) out.push(R("il-apld", "Illinois Anti-Predatory Lending Database certificate", "Review only", `${f.county} County is a covered county under the Illinois Anti-Predatory Lending Database Program.`, "765 ILCS 77/70", { state: "IL" }));
    if (st === "WI") out.push(R("wi-mp", "Wisconsin Marital Property Act notice", "eSign", "Wisconsin is a marital property state: the lender must be told of any marital property agreement.", "Wis. Stat. § 766.56", { state: "WI" }));
    if (st === "MI") out.push(R("mi-ccn", "Michigan Consumer Caution and Home Ownership Counseling Notice", "eSign", "Michigan property: required notice under the Consumer Mortgage Protection Act.", "Michigan Consumer Mortgage Protection Act", { state: "MI" }));
    if (st === "MI") out.push(R("mi-bor", "Michigan Borrower's Bill of Rights", "Review only", "Michigan-licensed lenders and brokers give the borrower's bill of rights.", "Michigan Mortgage Brokers, Lenders, and Servicers Licensing Act", { state: "MI" }));
    if (st === "OH") out.push(R("oh-mlods", "Ohio Mortgage Loan Origination Disclosure Statement", "eSign", "Ohio Residential Mortgage Lending Act disclosure from the originator.", "Ohio Rev. Code ch. 1322", { state: "OH" }));
  }
  if (kind === "Closing package") {
    const si = SECURITY_INSTRUMENT[st];
    if (si) out.push(R(`si-${st.toLowerCase()}`, si.name, "Wet sign", `Security instrument for ${st}. Notarized and recorded.`, `Fannie Mae/Freddie Mac uniform instrument, ${si.form}`, { form: si.form, state: st }));
    else out.push(R("si-other", `Security instrument (${st || "state not set"})`, "Wet sign", "No sample rule for this state yet: confirm the instrument with DocMagic.", "Not in the sample rules", { state: st }));
  }
  return out;
}

export function requiredDocs(l: Loan, kind: DocPackageKind): DocReq[] {
  const f = factsOf(l), fha = f.type === "FHA", va = f.type === "VA", usda = f.type === "USDA-RD", out: DocReq[] = [];
  if (kind === "Initial disclosures" || kind === "Redisclosure") {
    if (kind === "Initial disclosures") out.push(R("econsent", "eSign consent (E-SIGN disclosure)", "eSign", "Needed before any disclosure can be delivered electronically.", "E-SIGN Act, 15 U.S.C. § 7001(c)"));
    out.push(R(kind === "Redisclosure" ? "le-rev" : "le", kind === "Redisclosure" ? "Revised Loan Estimate" : "Loan Estimate", "eSign", kind === "Redisclosure" ? "Revised for the change of circumstance." : "Within 3 business days of application.", "Reg Z § 1026.19(e)"));
    if (kind === "Redisclosure") return out;
    out.push(R("itp", "Intent to proceed", "eSign", "No fees except the credit report before the borrower says they intend to proceed.", "Reg Z § 1026.19(e)(2)(i)"));
    out.push(R("urla", "Uniform Residential Loan Application (1003)", "eSign", "Signed application.", "Fannie Mae Form 1003 / Freddie Mac Form 65"));
    out.push(R("hoc", "Homeownership counseling organizations list", "Review only", "Within 3 business days of application.", "Reg X § 1024.20"));
    if (f.purchase) out.push(R("toolkit", "Your Home Loan Toolkit", "Review only", "Purchase loans.", "Reg Z § 1026.19(g)"));
    if (f.shoppable) out.push(R("ssp", "Written list of service providers", "Review only", "There are services the borrower can shop for (Section C).", "Reg Z § 1026.19(e)(1)(vi)"));
    if (f.affiliates) out.push(R("afba", "Affiliated business arrangement disclosure", "eSign", "A fee goes to an affiliate of the lender or broker.", "Reg X § 1024.15"));
    out.push(R("ecoa-val", "Right to receive a copy of the appraisal", "Review only", "Within 3 business days of application.", "Reg B § 1002.14(a)(2)"));
    out.push(R("servicing", "Servicing disclosure statement", "Review only", "Whether the loan may be transferred for servicing.", "Reg X § 1024.33(a)"));
    out.push(R("fcra", "Credit score disclosure (notice to home loan applicant)", "Review only", "Scores used in the decision.", "FCRA § 609(g)"));
    out.push(R("4506c", "IRS Form 4506-C", "eSign", "Tax transcript authorization.", "Agency and investor requirement"));
    if (f.broker) out.push(R("anti-steer", "Loan options disclosure (anti-steering)", "eSign", "Broker loan: shows the loan options presented to the borrower.", "Reg Z § 1026.36(e)"));
    if (fha) out.push(R("fha-icc", "FHA Informed Consumer Choice Disclosure", "Review only", "FHA loans.", "HUD Handbook 4000.1"), R("fha-92900a", "HUD/VA Addendum to URLA (HUD-92900-A)", "eSign", "FHA loans.", "HUD Handbook 4000.1"), R("fha-notice", "For Your Protection: Get a Home Inspection (HUD-92564-CN)", "Review only", "FHA purchase.", "HUD Handbook 4000.1"));
    if (va) out.push(R("va-92900a", "HUD/VA Addendum to URLA (VA 26-1802a)", "eSign", "VA loans.", "VA Lenders Handbook"), R("va-counsel", "Counseling Checklist for Military Homebuyers (VA 26-0592)", "eSign", "VA loans to active-duty borrowers.", "VA Lenders Handbook"));
    if (usda) out.push(R("usda-adm", "USDA Uniform Residential Loan Application Addendum (RD 3555-21)", "eSign", "USDA loans.", "7 CFR 3555"));
  }
  if (kind === "Initial CD") {
    out.push(R("cd", "Closing Disclosure", "eSign", "Received at least 3 business days before consummation.", "Reg Z § 1026.19(f)"));
  }
  if (kind === "Closing package") {
    out.push(R("cd-final", "Final Closing Disclosure", "eSign", "Signed at closing.", "Reg Z § 1026.19(f)"));
    if (fha) out.push(R("note-fha", "FHA Note", "Wet sign", "FHA model note.", "HUD Handbook 4000.1", { form: "FHA" }));
    else if (va) out.push(R("note-va", "VA Note", "Wet sign", "VA-guaranteed loan note.", "VA Lenders Handbook", { form: "VA" }));
    else out.push(R("note", "Multistate Fixed Rate Note", "Wet sign", "Promissory note.", "Fannie Mae/Freddie Mac uniform instrument, Form 3200", { form: "Form 3200" }));
    if (f.condo) out.push(R("r-condo", "Condominium Rider", "Wet sign", "Condo property.", "Form 3140", { form: "Form 3140" }));
    if (f.pud) out.push(R("r-pud", "Planned Unit Development Rider", "Wet sign", "PUD property.", "Form 3150", { form: "Form 3150" }));
    if (f.units > 1) out.push(R("r-14", "1-4 Family Rider", "Wet sign", "2 to 4 units.", "Form 3170", { form: "Form 3170" }));
    if (f.second) out.push(R("r-2nd", "Second Home Rider", "Wet sign", "Second home.", "Form 3890", { form: "Form 3890" }));
    if (f.escrows) out.push(R("iead", "Initial escrow account disclosure", "eSign", "There's an escrow account.", "Reg X § 1024.17(g)"));
    if (f.refi && f.primary) out.push(R("rtc", "Notice of right to cancel", "Wet sign", "Refinance of the borrower's home: 3-day right of rescission.", "Reg Z § 1026.23"));
    out.push(R("fpl", "First payment letter", "eSign", "When and where the first payment is due.", "Lender requirement"));
    out.push(R("occ", "Occupancy affidavit", "Wet sign", `Occupancy: ${l.urla.property.occupancy || "not set"}.`, "Investor requirement"));
    out.push(R("name-aff", "Signature and name affidavit", "Wet sign", "Notarized.", "Investor requirement"));
    out.push(R("ce", "Compliance agreement (errors and omissions)", "eSign", "Lets the lender correct clerical errors.", "Lender requirement"));
    out.push(R("w9", "Request for taxpayer ID (W-9)", "eSign", "Interest reporting.", "IRS"));
    if (fha && f.purchase) out.push(R("fha-amend", "FHA amendatory clause and real estate certification", "Wet sign", "FHA purchase.", "HUD Handbook 4000.1"));
  }
  return [...out, ...stateItems(f, kind)];
}

/** Who signs: every borrower; the broker's loan originator signs the 1003; the settlement agent on closing packages. */
export function signersFor(l: Loan, kind: DocPackageKind): { name: string; role: "Borrower" | "Loan originator" | "Settlement agent" }[] {
  const out: { name: string; role: "Borrower" | "Loan originator" | "Settlement agent" }[] = l.urla.borrowers.map((b) => ({ name: [b.first, b.last].filter(Boolean).join(" ") || "Borrower", role: "Borrower" }));
  if (kind === "Initial disclosures") out.push({ name: l.loanOfficer, role: "Loan originator" });
  if (kind === "Closing package") out.push({ name: l.req.titleCompany || "Settlement agent", role: "Settlement agent" });
  return out;
}
