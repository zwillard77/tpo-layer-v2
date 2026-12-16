import { describe, expect, it } from "vitest";
import { toDate, type Now } from "./calendar";
import { runAction, replay } from "./actions";
import type { Ctx } from "./pipeline";
import { S } from "./stages";
import * as P from "./urla";
import { getPath, urlaNumbers } from "./urla";
import { URLA_SCHEMA, declarationFlags, issuesBySection, urlaIssues, type FieldDef, type ListDef } from "./urlaSchema";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import type { Loan } from "../los/types";

const today = toDate("2026-12-03");
const now: Now = { day: today, mins: 600 };
const ctx: Ctx = { now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER };
const loans = mockLoans(today);
const byName = (n: string) => loans.find((l) => l.borrower.includes(n))!;
const ok = (r: ReturnType<typeof runAction>) => { if (!r.ok) throw new Error(r.error); return r.loan; };
const set = (l: Loan, path: string, value: string | boolean) => ok(runAction(l, { type: "setUrla", path, value }, ctx));
const add = (l: Loan, list: string) => ok(runAction(l, { type: "addUrlaRow", list }, ctx));

/* Every labelled item on the official form (Effective 1/2021), checked against the schema. */
const OFFICIAL: Record<string, string[]> = {
  "1a": ["First name", "Middle", "Last name", "Suffix", "Social Security Number or ITIN", "Alternate names", "Date of birth", "Citizenship", "Type of credit",
    "Total number of borrowers", "your initials", "Other borrower(s)", "Marital status", "Dependents", "Ages", "Home phone", "Cell phone", "Work phone", "Ext.",
    "Email", "Street", "Unit #", "City", "State", "ZIP", "Country", "How long at address: years", "Months", "Housing", "Rent ($/month)",
    "Former address", "Mailing address"],
  addendum: ["real property rights similar to those of a legal spouse", "Type of relationship", "State in which the relationship was formed"],
  "1b-1c": ["Employer or business name", "Phone", "Position or title", "Start date", "In this line of work: years", "family member, property seller, real estate agent",
    "business owner or self-employed", "Ownership share", "Monthly income (or loss)", "Base", "Overtime", "Bonus", "Commission", "Military entitlements", "Other",
    "Gross monthly income: total"],
  "1d": ["Previous employment", "End date", "Previous gross monthly income", "I was the business owner or self-employed"],
  "1e": ["Income source", "Monthly income"],
  "2": ["Account type", "Financial institution", "Account number", "Cash or market value", "Asset or credit type", "Company name", "Unpaid balance",
    "Paid off at or before closing", "Monthly payment", "Other liabilities and expenses"],
  "3": ["I do not own any real estate", "Property value", "Status", "Intended occupancy", "Monthly insurance, taxes, association dues", "Monthly rental income",
    "Net monthly rental income", "Creditor name", "Monthly mortgage payment", "Type", "Credit limit"],
  "4": ["Loan amount", "Loan purpose", "County", "Number of units", "Occupancy", "Mixed-use property", "Manufactured home", "Lien type",
    "Loan amount / amount to be drawn", "Expected monthly rental income", "Expected net monthly rental income", "Asset type", "Deposited / not deposited", "Source"],
  "5": ["Will you occupy the property", "ownership interest in another property", "What type of property", "How did you hold title", "family relationship or business affiliation",
    "borrowing any money", "what is the amount", "mortgage loan on another property", "any new credit", "lien that could take priority", "co-signer or guarantor",
    "outstanding judgments", "delinquent or in default on a Federal debt", "party to a lawsuit", "conveyed title", "pre-foreclosure sale or short sale",
    "foreclosed upon", "declared bankruptcy", "Chapter 7", "Chapter 11", "Chapter 12", "Chapter 13"],
  "6": ["Borrower has signed Section 6", "Date signed"],
  "7": ["ever serve", "Currently serving on active duty", "Projected expiration date", "retired, discharged, or separated", "non-activated member of the Reserve", "Surviving spouse"],
  "8": ["Hispanic or Latino", "Mexican", "Puerto Rican", "Cuban", "Other Hispanic or Latino", "Print origin", "Not Hispanic or Latino", "I do not wish to provide",
    "American Indian or Alaska Native", "tribe", "Asian", "Asian Indian", "Chinese", "Filipino", "Japanese", "Korean", "Vietnamese", "Other Asian", "Print race",
    "Black or African American", "Native Hawaiian or Other Pacific Islander", "Native Hawaiian", "Guamanian or Chamorro", "Samoan", "Other Pacific Islander", "White",
    "Sex", "provided through", "ethnicity of the borrower collected on the basis of visual observation", "sex of the borrower collected", "race of the borrower collected"],
  "9": ["Loan originator organization name", "Address", "Organization NMLSR ID#", "State license ID#", "Loan originator name", "Loan originator NMLSR ID#", "Loan originator has signed"],
  L1: ["lives in a community property state", "property is in a community property state", "contract for deed", "renovation", "construction-conversion",
    "Construction closing", "Construction / improvement costs", "Lot acquired date", "Original cost of lot", "Refinance type", "Refinance program",
    "energy-related improvements", "clean energy lien", "Project type"],
  L2: ["Title to the property will be held in what name", "currently held in what name", "Estate will be held in", "Leasehold expiration date",
    "Manner in which title will be held", "inter vivos (living) trust", "land trust", "Indian Country land tenure"],
  L3: ["Mortgage type applied for", "Note rate", "Loan term (months)", "Mortgage lien type", "Amortization type", "initial period prior to first adjustment",
    "subsequent adjustment period", "Balloon", "Balloon term", "Interest only", "Interest only term", "Negative amortization", "Prepayment penalty",
    "Prepayment penalty term", "Temporary interest rate buydown", "Initial buydown rate", "First mortgage (P&I)", "Subordinate lien(s) (P&I)", "Homeowner's insurance",
    "Supplemental property insurance", "Property taxes", "Mortgage insurance", "Association / project dues", "Total"],
  L4: ["A. Sales contract price", "B. Improvements", "C. Land", "D. For refinance", "E. Credit cards and other debts paid off", "F. Borrower closing costs",
    "G. Discount points", "H. Total due from borrower", "I. Loan amount", "Financed mortgage insurance", "J. Other new mortgage loans", "K. Total mortgage loans",
    "L. Seller credits", "M. Other credits", "N. Total credits", "Cash from / to the borrower"],
  continuation: ["more space to complete the application"],
};
const allLabels = (() => {
  const out: string[] = [];
  const fromList = (ld: ListDef) => { ld.cols.forEach((f: FieldDef) => out.push(f.label)); if (ld.sub) { out.push(ld.sub.title); fromList(ld.sub.list); } };
  URLA_SCHEMA.forEach((s) => s.groups.forEach((g) => { out.push(g.title); if (g.dna) out.push(g.dna.label); g.fields?.forEach((f) => out.push(f.label)); if (g.list) fromList(g.list); }));
  return out.join("\n").toLowerCase();
})();

describe("coverage of the official Form 1003 (Effective 1/2021)", () => {
  for (const [sec, items] of Object.entries(OFFICIAL)) it(`section ${sec}: every item has a field`, () => {
    const missing = items.filter((x) => !allLabels.includes(x.toLowerCase()));
    expect(missing).toEqual([]);
  });
  it("picklists match the form", () => {
    expect(P.INCOME_SOURCES).toHaveLength(21);
    expect(P.ASSET_TYPES).toHaveLength(13);
    expect(P.CREDIT_TYPES).toHaveLength(7);
    expect(P.GIFT_SOURCES).toHaveLength(10);
    expect(P.DECLARATIONS.map((d) => d.k)).toEqual(["A", "A1", "B", "C", "D1", "D2", "E", "F", "G", "H", "I", "J", "K", "L", "M"]);
  });
});

describe("1003 math", () => {
  it("proposed payment, income and DTI add up", () => {
    const n = urlaNumbers(byName("Okafor"));
    expect(n.housing).toBeCloseTo(n.pi + n.subordinatePI + n.hoi + n.supplementalIns + n.taxes + n.mi + n.dues + n.other, 6);
    expect(n.back).toBeCloseTo((n.housing + n.debts) / n.income, 6);
  });
  it("L4 cash to close is H minus K minus N", () => {
    const n = urlaNumbers(byName("Okafor"));
    expect(n.H).toBe(n.A + n.B + n.C + n.D + n.E + n.F + n.G);
    expect(n.cash).toBeCloseTo(n.H - n.K - n.N, 6);
    expect(n.M).toBeGreaterThan(0); // earnest money credit from 2b
  });
  it("a debt paid off at closing leaves DTI and lands on L4 line E", () => {
    const l = byName("Okafor"), before = urlaNumbers(l);
    const after = urlaNumbers(set(l, "liabilities.0.payoff", true));
    expect(after.debts).toBeCloseTo(before.debts - P.num(l.urla.liabilities[0].payment), 6);
    expect(after.E).toBeCloseTo(before.E + P.num(l.urla.liabilities[0].balance), 6);
  });
  it("a retained rental adds 75% of rent less its payment", () => {
    let l = byName("Okafor");
    l = set(l, "reoDna", false); l = add(l, "reo");
    l = set(l, "reo.0.status", "Retained"); l = set(l, "reo.0.rent", "2,000"); l = set(l, "reo.0.expenses", "300");
    l = add(l, "reo.0.mortgages"); l = set(l, "reo.0.mortgages.0.payment", "900");
    expect(urlaNumbers(l).rentalIncome).toBeCloseTo(2000 * 0.75 - 1200, 6);
  });
  it("self-employed 25%+ owners count monthly income (or loss), not wages", () => {
    let l = byName("Okafor");
    l = set(l, "borrowers.0.jobs.0.selfEmployed", true); l = set(l, "borrowers.0.jobs.0.ownership", "25% or more"); l = set(l, "borrowers.0.jobs.0.incomeLoss", "-500");
    expect(P.jobIncome(l.urla.borrowers[0].jobs[0])).toBe(-500);
  });
  it("the sample denied loan really is over 50% DTI", () => expect(urlaNumbers(byName("Victor")).back).toBeGreaterThan(0.5));
});

describe("1003 checks", () => {
  it("complete sample applications have no issues", () => {
    for (const n of ["Okafor", "Marcus", "Tom Kowalski", "Samuel"]) expect(urlaIssues(byName(n), today), n).toEqual([]);
  });
  it("the brand-new application has gaps across the form", () => {
    const s = issuesBySection(urlaIssues(byName("Luis Ortega"), today));
    for (const k of ["s1a", "s1b", "s2", "s4", "s5", "s6", "s8", "l3"] as const) expect(s[k].length, k).toBeGreaterThan(0);
  });
  it("conditional fields become required only when they apply", () => {
    let l = byName("Okafor");
    l = set(l, "l3.amortization", "Adjustable Rate");
    expect(urlaIssues(l, today).filter((x) => x.section === "l3").map((x) => x.path)).toEqual(["l3.armInitial", "l3.armSubsequent"]);
    l = set(l, "borrowers.0.decl.C", "Yes");
    expect(urlaIssues(l, today).some((x) => x.path === "borrowers.0.decl.Camount")).toBe(true);
    l = set(l, "borrowers.0.decl.M", "Yes");
    expect(urlaIssues(l, today).some((x) => x.message.includes("bankruptcy type"))).toBe(true);
  });
  it("catches bad formats", () => {
    let l = byName("Okafor");
    l = set(l, "borrowers.0.dob", "1990-05-01");
    l = set(l, "property.zip", "6054");
    l = set(l, "borrowers.0.email", "marcus@");
    const msgs = urlaIssues(l, today).map((x) => x.message).join("\n");
    expect(msgs).toMatch(/Use MM\/DD\/YYYY/); expect(msgs).toMatch(/ZIP must be 5 digits/); expect(msgs).toMatch(/valid email/);
  });
  it("flags a borrower under 18 and a short employment history", () => {
    let l = set(byName("Okafor"), "borrowers.0.dob", "01/15/2010");
    l = set(l, "borrowers.0.jobs.0.startDate", "06/01/2026");
    const msgs = urlaIssues(l, today).map((x) => x.message).join("\n");
    expect(msgs).toMatch(/at least 18/); expect(msgs).toMatch(/Less than 2 years of employment/);
  });
  it("a does-not-apply box with an empty list is fine; unchecked and empty is not", () => {
    let l = byName("Okafor");
    expect(l.urla.giftsDna).toBe(true);
    expect(urlaIssues(l, today).filter((x) => x.path === "giftsDna")).toEqual([]);
    l = set(l, "giftsDna", false);
    expect(urlaIssues(l, today).filter((x) => x.path === "giftsDna")).toHaveLength(1);
  });
  it("flags occupancy that contradicts declaration A", () => {
    const l = set(byName("Okafor"), "property.occupancy", "Investment Property");
    expect(urlaIssues(l, today).filter((x) => x.kind === "conflict" && x.section === "s5")).toHaveLength(2);
  });
  it("Yes answers needing an explanation are listed; A and A1 are not", () => {
    expect(declarationFlags(byName("Hannah")).map((f) => f.k)).toEqual(["G"]);
    expect(declarationFlags(byName("Okafor"))).toEqual([]);
  });
});

describe("editing the 1003", () => {
  it("saves a field, logs it by name, and replays the same way", () => {
    const base = byName("Priya");
    const r = runAction(base, { type: "setUrla", path: "borrowers.0.cellPhone", value: "(312) 555-0199" }, ctx);
    const l = ok(r);
    expect(getPath(l.urla, "borrowers.0.cellPhone")).toBe("(312) 555-0199");
    expect(l.activity.at(-1)!.text).toMatch(/^1003 edit: 1a · Priya Raman, Cell phone \(after submission/);
    expect(replay([base], [r.record!])[0].urla).toEqual(l.urla);
  });
  it("never stores more than the last 4 of an SSN", () => {
    expect(runAction(byName("Priya"), { type: "setUrla", path: "borrowers.0.ssnLast4", value: "123456789" }, ctx).ok).toBe(false);
    expect(runAction(byName("Priya"), { type: "setUrla", path: "borrowers.0.ssnLast4", value: "6789" }, ctx).ok).toBe(true);
  });
  it("refuses unknown fields, wrong kinds and no-op edits", () => {
    const l = byName("Priya");
    expect(runAction(l, { type: "setUrla", path: "borrowers.0.ssn", value: "x" }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "setUrla", path: "liabilities.0.payoff", value: "yes" }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "setUrla", path: "borrowers.0.first", value: "Priya" }, ctx).ok).toBe(false);
  });
  it("adds and removes rows in nested lists, and borrowers up to 4", () => {
    let l = byName("Priya");
    l = add(l, "borrowers.0.prevJobs");
    expect(l.urla.borrowers[0].prevJobs).toHaveLength(1);
    l = add(l, "borrowers"); l = add(l, "borrowers"); l = add(l, "borrowers");
    expect(l.urla.borrowers).toHaveLength(4);
    expect(runAction(l, { type: "addUrlaRow", list: "borrowers" }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "removeUrlaRow", list: "borrowers", index: 0 }, ctx).ok).toBe(false);
    l = ok(runAction(l, { type: "removeUrlaRow", list: "borrowers", index: 3 }, ctx));
    expect(l.urla.borrowers).toHaveLength(3);
    expect(runAction(l, { type: "addUrlaRow", list: "nonsense" }, ctx).ok).toBe(false);
  });
  it("is locked from Clear to Close on, and on closed-out loans", () => {
    const ctc = loans.find((l) => l.stage === S.CTC)!;
    expect(runAction(ctc, { type: "setUrla", path: "borrowers.0.cellPhone", value: "(312) 555-0100" }, ctx).ok).toBe(false);
    expect(runAction(byName("Coleman"), { type: "addUrlaRow", list: "assets" }, ctx).ok).toBe(false);
  });
});
