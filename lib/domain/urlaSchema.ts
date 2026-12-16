/**
 * Every field on the Uniform Residential Loan Application (Form 1003, Effective 1/2021), in form order.
 * The 1003 screens are drawn from this list, and the completeness checks run from it, so a field
 * added here shows up on screen and gets checked with no other change.
 */
import type { Loan, Urla, UrlaBorrower } from "../los/types";
import * as P from "./urla";
import { getAt, getPath, mortgageType, num, shortName, termYears, urlaNumbers } from "./urla";

/* ---------- schema types ---------- */
export type Kind = "text" | "money" | "select" | "yn" | "check" | "date" | "phone" | "email" | "zip" | "state" | "int" | "pct"
  | "last4" | "ssn" | "textarea" | "calc";
export interface Ctx { l: Loan; u: Urla; b?: UrlaBorrower; bi?: number; row?: Record<string, unknown>; ri?: number }
export interface FieldDef {
  k: string; label: string; kind: Kind;
  options?: readonly string[] | ((c: Ctx) => string[]);
  req?: boolean | ((c: Ctx) => boolean);
  show?: (c: Ctx) => boolean;
  calc?: (c: Ctx) => string;
  wide?: boolean; full?: boolean; hint?: string; placeholder?: string;
}
export interface ListDef { k: string; noun: string; layout: "table" | "cards"; cols: FieldDef[]; sub?: { title: string; list: ListDef }; titleOf?: (c: Ctx) => string; minRows?: number }
export interface GroupDef {
  title: string; ref: string;
  per?: "borrower";
  base?: string;                 // prefix for field keys; "{b}" is replaced with the borrower index
  dna?: { k: string; label: string };
  fields?: FieldDef[];
  list?: ListDef;
  show?: (c: Ctx) => boolean;
  note?: string | ((c: Ctx) => string);
}
export type SectionId = "s1a" | "s1b" | "s2" | "s3" | "s4" | "s5" | "s6" | "s7" | "s8" | "s9" | "l1" | "l2" | "l3" | "l4" | "cont";
export interface SectionDef { id: SectionId; label: string; form: string; part: "borrower" | "lender"; groups: GroupDef[]; intro?: string }

const usd = (n: number) => (n < 0 ? "-$" : "$") + Math.round(Math.abs(n)).toLocaleString("en-US");
const yn = (k: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ k, label, kind: "yn", req: true, full: true, ...extra });
const ownerOpts = (c: Ctx) => [...c.u.borrowers.map((b, i) => shortName(b, i)), "Joint"];
const addrFields = (req: boolean, country = true): FieldDef[] => [
  { k: "street", label: "Street", kind: "text", req, wide: true }, { k: "unit", label: "Unit #", kind: "text" },
  { k: "city", label: "City", kind: "text", req }, { k: "state", label: "State", kind: "state", req }, { k: "zip", label: "ZIP", kind: "zip", req },
  ...(country ? [{ k: "country", label: "Country", kind: "text" as Kind, req }] : []),
];
const housingFields = (k: string): FieldDef[] => [
  { k: `${k}.years`, label: "How long at address: years", kind: "int", req: true },
  { k: `${k}.months`, label: "Months", kind: "int" },
  { k: `${k}.housing`, label: "Housing", kind: "select", options: P.HOUSING, req: true },
  { k: `${k}.rent`, label: "Rent ($/month)", kind: "money", req: true, show: (c) => (getAt(c.u, `borrowers.${c.bi}.${k}.housing`) as string) === "Rent" },
];
const prefix = (k: string, fs: FieldDef[]) => fs.map((f) => ({ ...f, k: `${k}.${f.k}` }));
const isJoint = (c: Ctx) => c.u.borrowers.length > 1;

/* ---------- Section 1: Borrower Information ---------- */
const S1A: SectionDef = { id: "s1a", label: "1a. Personal Information", form: "Section 1a + Unmarried Addendum", part: "borrower", groups: [
  { title: "Personal information", ref: "1a", per: "borrower", base: "borrowers.{b}", fields: [
    { k: "first", label: "First name", kind: "text", req: true }, { k: "middle", label: "Middle", kind: "text" },
    { k: "last", label: "Last name", kind: "text", req: true }, { k: "suffix", label: "Suffix", kind: "text", placeholder: "Jr., Sr., III" },
    { k: "ssnLast4", label: "Social Security Number or ITIN", kind: "ssn", req: true, hint: "Sandbox keeps only the last 4 digits." },
    { k: "dob", label: "Date of birth", kind: "date", req: true },
    { k: "alternateNames", label: "Alternate names (names used for prior credit)", kind: "text", full: true },
    { k: "citizenship", label: "Citizenship", kind: "select", options: P.CITIZENSHIP, req: true },
    { k: "creditType", label: "Type of credit", kind: "select", options: P.CREDIT_TYPE, req: true },
    { k: "totalBorrowers", label: "Total number of borrowers", kind: "calc", calc: (c) => String(c.u.borrowers.length), show: (c) => c.b?.creditType === "Joint" },
    { k: "jointInitials", label: "Joint credit: your initials", kind: "text", req: (c) => c.b?.creditType === "Joint", show: (c) => c.b?.creditType === "Joint" },
    { k: "otherBorrowers", label: "Other borrower(s) applying for this loan", kind: "calc", wide: true, show: isJoint,
      calc: (c) => c.u.borrowers.filter((_, i) => i !== c.bi).map((b) => P.fullName(b)).join(", ") },
    { k: "marital", label: "Marital status", kind: "select", options: P.MARITAL, req: true },
    { k: "dependentsCount", label: "Dependents (not listed by another borrower): number", kind: "int" },
    { k: "dependentsAges", label: "Ages", kind: "text", show: (c) => num(c.b?.dependentsCount) > 0, req: (c) => num(c.b?.dependentsCount) > 0 },
  ] },
  { title: "Contact information", ref: "1a", per: "borrower", base: "borrowers.{b}", fields: [
    { k: "homePhone", label: "Home phone", kind: "phone" }, { k: "cellPhone", label: "Cell phone", kind: "phone" },
    { k: "workPhone", label: "Work phone", kind: "phone" }, { k: "workExt", label: "Ext.", kind: "int" },
    { k: "email", label: "Email", kind: "email", req: true, wide: true },
  ] },
  { title: "Current address", ref: "1a", per: "borrower", base: "borrowers.{b}", fields: [...prefix("current", addrFields(true)), ...housingFields("current")] },
  { title: "Former address", ref: "1a", per: "borrower", base: "borrowers.{b}", dna: { k: "formerDna", label: "Does not apply" },
    note: "Required if at the current address less than 2 years.",
    show: (c) => num(c.b?.current.years) * 12 + num(c.b?.current.months) < 24 || !c.b?.formerDna,
    fields: [...prefix("former", addrFields(true)), ...housingFields("former")] },
  { title: "Mailing address, if different from current address", ref: "1a", per: "borrower", base: "borrowers.{b}", dna: { k: "mailingDna", label: "Does not apply" },
    fields: prefix("mailing", addrFields(true)) },
  { title: "Unmarried Addendum", ref: "Addendum", per: "borrower", base: "borrowers.{b}.unmarried", show: (c) => c.b?.marital === "Unmarried",
    note: "Completed when the borrower is unmarried and the lender needs to know about a relationship with real property rights similar to a spouse's.",
    fields: [
      yn("relationship", "Are you in a relationship with an individual where you have real property rights similar to those of a legal spouse?"),
      { k: "type", label: "Type of relationship", kind: "select", options: P.UNMARRIED_TYPES, req: true, show: (c) => c.b?.unmarried.relationship === "Yes" },
      { k: "explain", label: "Explain", kind: "text", wide: true, req: true, show: (c) => c.b?.unmarried.relationship === "Yes" && c.b?.unmarried.type === "Other" },
      { k: "state", label: "State in which the relationship was formed", kind: "state", req: true, show: (c) => c.b?.unmarried.relationship === "Yes" },
    ] },
] };

const jobCols: FieldDef[] = [
  { k: "employer", label: "Employer or business name", kind: "text", req: true, wide: true }, { k: "phone", label: "Phone", kind: "phone" },
  ...addrFields(true),
  { k: "position", label: "Position or title", kind: "text", req: true }, { k: "startDate", label: "Start date", kind: "date", req: true },
  { k: "lineYears", label: "In this line of work: years", kind: "int" }, { k: "lineMonths", label: "Months", kind: "int" },
  { k: "partyToTransaction", label: "I am employed by a family member, property seller, real estate agent, or other party to the transaction.", kind: "check", full: true },
  { k: "selfEmployed", label: "I am the business owner or self-employed.", kind: "check", full: true },
  { k: "ownership", label: "Ownership share", kind: "select", options: P.OWNERSHIP, req: true, show: (c) => !!c.row?.selfEmployed },
  { k: "incomeLoss", label: "Monthly income (or loss)", kind: "money", req: true, show: (c) => !!c.row?.selfEmployed },
  { k: "base", label: "Base", kind: "money" }, { k: "overtime", label: "Overtime", kind: "money" }, { k: "bonus", label: "Bonus", kind: "money" },
  { k: "commission", label: "Commission", kind: "money" }, { k: "military", label: "Military entitlements", kind: "money" }, { k: "other", label: "Other", kind: "money" },
  { k: "total", label: "Gross monthly income: total", kind: "calc", calc: (c) => usd(P.jobIncome(c.row as unknown as Parameters<typeof P.jobIncome>[0])) },
];
const S1B: SectionDef = { id: "s1b", label: "1b–1e. Employment and Income", form: "Sections 1b, 1c, 1d, 1e", part: "borrower", groups: [
  { title: "Current employment / self-employment and income (1b), and additional employment (1c)", ref: "1b–1c", per: "borrower", base: "borrowers.{b}",
    dna: { k: "jobsDna", label: "Does not apply" },
    list: { k: "jobs", noun: "employer", layout: "cards", cols: jobCols, minRows: 1, titleOf: (c) => (c.ri === 0 ? "1b. Current employment" : `1c. Additional employment ${c.ri}`) } },
  { title: "Previous employment / self-employment and income (1d)", ref: "1d", per: "borrower", base: "borrowers.{b}",
    dna: { k: "prevJobsDna", label: "Does not apply" }, note: "Provide at least 2 years of current and previous employment and income.",
    list: { k: "prevJobs", noun: "previous employer", layout: "cards", cols: [
      { k: "employer", label: "Employer or business name", kind: "text", req: true, wide: true }, ...addrFields(true),
      { k: "position", label: "Position or title", kind: "text", req: true },
      { k: "startDate", label: "Start date", kind: "date", req: true }, { k: "endDate", label: "End date", kind: "date", req: true },
      { k: "income", label: "Previous gross monthly income", kind: "money", req: true },
      { k: "selfEmployed", label: "I was the business owner or self-employed.", kind: "check", full: true },
    ], titleOf: (c) => `Previous employer ${(c.ri ?? 0) + 1}` } },
  { title: "Income from other sources (1e)", ref: "1e", per: "borrower", base: "borrowers.{b}", dna: { k: "otherIncomeDna", label: "Does not apply" },
    note: "Alimony, child support or separate maintenance only if the borrower wants it considered.",
    list: { k: "otherIncome", noun: "income source", layout: "table", cols: [
      { k: "source", label: "Income source", kind: "select", options: P.INCOME_SOURCES, req: true },
      { k: "amount", label: "Monthly income", kind: "money", req: true },
    ] } },
] };

/* ---------- Section 2: Assets and Liabilities ---------- */
const S2: SectionDef = { id: "s2", label: "2. Assets and Liabilities", form: "Sections 2a–2d", part: "borrower", groups: [
  { title: "Assets: bank, retirement and other accounts you have (2a)", ref: "2a", dna: { k: "assetsDna", label: "Does not apply" },
    list: { k: "assets", noun: "account", layout: "table", cols: [
      { k: "owner", label: "Borrower", kind: "select", options: ownerOpts, req: true },
      { k: "type", label: "Account type", kind: "select", options: P.ASSET_TYPES, req: true },
      { k: "institution", label: "Financial institution", kind: "text", req: true },
      { k: "account", label: "Account number (last 4)", kind: "last4", req: true },
      { k: "value", label: "Cash or market value", kind: "money", req: true },
    ] } },
  { title: "Other assets and credits you have (2b)", ref: "2b", dna: { k: "otherAssetsDna", label: "Does not apply" },
    list: { k: "otherAssets", noun: "asset or credit", layout: "table", cols: [
      { k: "owner", label: "Borrower", kind: "select", options: ownerOpts, req: true },
      { k: "type", label: "Asset or credit type", kind: "select", options: [...P.OTHER_ASSET_TYPES, ...P.CREDIT_TYPES], req: true },
      { k: "value", label: "Cash or market value", kind: "money", req: true },
    ] } },
  { title: "Liabilities: credit cards, other debts and leases you owe (2c)", ref: "2c", dna: { k: "liabilitiesDna", label: "Does not apply" },
    note: "List all liabilities except real estate, including deferred payments.",
    list: { k: "liabilities", noun: "liability", layout: "table", cols: [
      { k: "owner", label: "Borrower", kind: "select", options: ownerOpts, req: true },
      { k: "type", label: "Account type", kind: "select", options: P.LIAB_TYPES, req: true },
      { k: "creditor", label: "Company name", kind: "text", req: true },
      { k: "account", label: "Account number (last 4)", kind: "last4", req: true },
      { k: "balance", label: "Unpaid balance", kind: "money", req: true },
      { k: "payoff", label: "Paid off at or before closing", kind: "check" },
      { k: "payment", label: "Monthly payment", kind: "money", req: true },
    ] } },
  { title: "Other liabilities and expenses (2d)", ref: "2d", dna: { k: "otherLiabilitiesDna", label: "Does not apply" },
    list: { k: "otherLiabilities", noun: "liability or expense", layout: "table", cols: [
      { k: "owner", label: "Borrower", kind: "select", options: ownerOpts, req: true },
      { k: "type", label: "Type", kind: "select", options: P.OTHER_LIAB_TYPES, req: true },
      { k: "payment", label: "Monthly payment", kind: "money", req: true },
    ] } },
] };

/* ---------- Section 3: Real Estate ---------- */
const S3: SectionDef = { id: "s3", label: "3. Real Estate", form: "Sections 3a–3c", part: "borrower", groups: [
  { title: "Properties you own (3a, 3b, 3c)", ref: "3a–3c", dna: { k: "reoDna", label: "I do not own any real estate" },
    note: (c) => (c.l.purpose === "Refinance" ? "List the property being refinanced first." : "Include properties sold or pending sale."),
    list: { k: "reo", noun: "property", layout: "cards", titleOf: (c) => `${["3a", "3b", "3c"][c.ri ?? 0] ?? "Additional"}. Property ${(c.ri ?? 0) + 1}`, cols: [
      { k: "owner", label: "Borrower", kind: "select", options: ownerOpts, req: true },
      ...addrFields(true),
      { k: "value", label: "Property value", kind: "money", req: true },
      { k: "status", label: "Status", kind: "select", options: P.REO_STATUS, req: true },
      { k: "occupancy", label: "Intended occupancy", kind: "select", options: P.REO_OCCUPANCY, req: true },
      { k: "expenses", label: "Monthly insurance, taxes, association dues, etc. if not in the mortgage payment", kind: "money", wide: true },
      { k: "rent", label: "Monthly rental income (2-4 unit primary or investment)", kind: "money", wide: true },
      { k: "net", label: "Net monthly rental income (lender calculates)", kind: "calc", calc: (c) => usd(P.reoNet(c.row as never, c.l.purpose === "Refinance" && c.ri === 0)) },
    ], sub: { title: "Mortgage loans on this property", list: { k: "mortgages", noun: "mortgage", layout: "table", cols: [
      { k: "creditor", label: "Creditor name", kind: "text", req: true },
      { k: "account", label: "Account number (last 4)", kind: "last4", req: true },
      { k: "payment", label: "Monthly mortgage payment", kind: "money", req: true },
      { k: "balance", label: "Unpaid balance", kind: "money", req: true },
      { k: "payoff", label: "Paid off at or before closing", kind: "check" },
      { k: "type", label: "Type", kind: "select", options: P.MORTGAGE_TYPES, req: true },
      { k: "creditLimit", label: "Credit limit (if applicable)", kind: "money" },
    ] } } } },
] };

/* ---------- Section 4: Loan and Property ---------- */
const S4: SectionDef = { id: "s4", label: "4. Loan and Property", form: "Sections 4a–4d", part: "borrower", groups: [
  { title: "Loan and property information (4a)", ref: "4a", base: "property", fields: [
    { k: "amount", label: "Loan amount", kind: "calc", calc: (c) => usd(c.l.amount), hint: "From the product and lock" },
    { k: "purpose", label: "Loan purpose", kind: "calc", calc: (c) => c.l.purpose },
    ...addrFields(true, false),
    { k: "county", label: "County", kind: "text", req: true },
    { k: "units", label: "Number of units", kind: "select", options: ["1", "2", "3", "4"], req: true },
    { k: "value", label: "Property value", kind: "money", req: true },
    { k: "salesPrice", label: "Sales contract price", kind: "money", req: true, show: (c) => c.l.purpose === "Purchase", hint: "Also line A of L4" },
    { k: "occupancy", label: "Occupancy", kind: "select", options: P.OCCUPANCY, req: true },
    yn("mixedUse", "Mixed-use property: Will you set aside space within this property to operate your own business (e.g., daycare facility, medical office, beauty/barber shop)?"),
    yn("manufactured", "Manufactured home: Is the property a manufactured home (e.g., a factory-built dwelling built on a permanent chassis)?"),
  ] },
  { title: "Other new mortgage loans on the property you are buying or refinancing (4b)", ref: "4b", dna: { k: "newMortgagesDna", label: "Does not apply" },
    list: { k: "newMortgages", noun: "new mortgage", layout: "table", cols: [
      { k: "creditor", label: "Creditor name", kind: "text", req: true },
      { k: "lien", label: "Lien type", kind: "select", options: P.LIEN, req: true },
      { k: "payment", label: "Monthly payment", kind: "money", req: true },
      { k: "amount", label: "Loan amount / amount to be drawn", kind: "money", req: true },
      { k: "creditLimit", label: "Credit limit (if applicable)", kind: "money" },
    ] } },
  { title: "Rental income on the property you want to purchase (4c)", ref: "4c", dna: { k: "rentalDna", label: "Does not apply" },
    show: (c) => c.l.purpose === "Purchase", note: "For purchase only. Complete for a 2-4 unit primary residence or an investment property.",
    fields: [
      { k: "expectedRent", label: "Expected monthly rental income", kind: "money", req: true },
      { k: "expectedNet", label: "Expected net monthly rental income (lender calculates)", kind: "calc", calc: (c) => usd(num(c.u.expectedRent) * 0.75), hint: "75% of expected rent" },
    ] },
  { title: "Gifts or grants you have been given or will receive for this loan (4d)", ref: "4d", dna: { k: "giftsDna", label: "Does not apply" },
    list: { k: "gifts", noun: "gift or grant", layout: "table", cols: [
      { k: "type", label: "Asset type", kind: "select", options: P.GIFT_TYPES, req: true },
      { k: "deposited", label: "Deposited / not deposited", kind: "select", options: P.GIFT_DEPOSITED, req: true },
      { k: "source", label: "Source", kind: "select", options: P.GIFT_SOURCES, req: true },
      { k: "value", label: "Cash or market value", kind: "money", req: true },
    ] } },
] };

/* ---------- Section 5: Declarations ---------- */
const declFields: FieldDef[] = P.DECLARATIONS.flatMap((q) => {
  const f: FieldDef = yn(q.k, `${q.k === "A1" ? "" : q.k + ". "}${q.q}`, q.k === "A1" ? { show: (c) => c.b?.decl.A === "Yes", req: (c) => c.b?.decl.A === "Yes" } : {});
  if (q.k === "A1") return [f,
    { k: "A1type", label: "(1) What type of property did you own?", kind: "select", options: P.A1_TYPE, req: true, show: (c) => c.b?.decl.A === "Yes" && c.b?.decl.A1 === "Yes" },
    { k: "A1title", label: "(2) How did you hold title to the property?", kind: "select", options: P.A1_TITLE, req: true, show: (c) => c.b?.decl.A === "Yes" && c.b?.decl.A1 === "Yes" }];
  if (q.k === "C") return [f, { k: "Camount", label: "If YES, what is the amount of this money?", kind: "money", req: true, show: (c) => c.b?.decl.C === "Yes" }];
  return [f];
});
const S5: SectionDef = { id: "s5", label: "5. Declarations", form: "Sections 5a–5b", part: "borrower", groups: [
  { title: "5a. About this property and your money for this loan", ref: "5a", per: "borrower", base: "borrowers.{b}.decl", fields: declFields.filter((f) => ["A", "A1", "A1type", "A1title", "B", "C", "Camount", "D1", "D2", "E"].includes(f.k)) },
  { title: "5b. About your finances", ref: "5b", per: "borrower", base: "borrowers.{b}.decl", fields: declFields.filter((f) => ["F", "G", "H", "I", "J", "K", "L", "M"].includes(f.k)) },
  { title: "Bankruptcy type (M)", ref: "5b", per: "borrower", base: "borrowers.{b}.bankruptcy", show: (c) => c.b?.decl.M === "Yes", note: "Identify the type(s) of bankruptcy.",
    fields: [{ k: "ch7", label: "Chapter 7", kind: "check" }, { k: "ch11", label: "Chapter 11", kind: "check" }, { k: "ch12", label: "Chapter 12", kind: "check" }, { k: "ch13", label: "Chapter 13", kind: "check" }] },
] };

/* ---------- Sections 6-9 ---------- */
const S6: SectionDef = { id: "s6", label: "6. Acknowledgments", form: "Section 6", part: "borrower",
  intro: "The borrower reviews and signs the Acknowledgments and Agreements: (1) complete information for this application, (2) the property's security, (3) the property's appraisal, value and condition, (4) electronic records and signatures, (5) delinquency, and (6) authorization for use and sharing of information. E-signing isn't connected yet; record the signature here.",
  groups: [{ title: "Signature", ref: "6", per: "borrower", base: "borrowers.{b}.ack", fields: [
    { k: "signed", label: "Borrower has signed Section 6", kind: "check", full: true },
    { k: "date", label: "Date signed", kind: "date", req: (c) => !!c.b?.ack.signed, show: (c) => !!c.b?.ack.signed },
  ] }] };
const S7: SectionDef = { id: "s7", label: "7. Military Service", form: "Section 7", part: "borrower", groups: [
  { title: "Military service of borrower", ref: "7", per: "borrower", base: "borrowers.{b}.military", fields: [
    yn("served", "Did you (or your deceased spouse) ever serve, or are you currently serving, in the United States Armed Forces?"),
    { k: "active", label: "Currently serving on active duty", kind: "check", full: true, show: (c) => c.b?.military.served === "Yes" },
    { k: "activeExpires", label: "Projected expiration date of service/tour", kind: "date", req: true, show: (c) => c.b?.military.served === "Yes" && !!c.b?.military.active },
    { k: "retired", label: "Currently retired, discharged, or separated from service", kind: "check", full: true, show: (c) => c.b?.military.served === "Yes" },
    { k: "reserve", label: "Only period of service was as a non-activated member of the Reserve or National Guard", kind: "check", full: true, show: (c) => c.b?.military.served === "Yes" },
    { k: "survivingSpouse", label: "Surviving spouse", kind: "check", full: true, show: (c) => c.b?.military.served === "Yes" },
  ] },
] };
const showIf = (k: keyof UrlaBorrower["demo"]) => (c: Ctx) => !!c.b?.demo[k];
const S8: SectionDef = { id: "s8", label: "8. Demographic Information", form: "Section 8", part: "borrower",
  intro: "Federal law requires the lender to ask for this information (HMDA). The borrower isn't required to provide it. Check one or more for ethnicity and race.",
  groups: [
    { title: "Ethnicity", ref: "8", per: "borrower", base: "borrowers.{b}.demo", fields: [
      { k: "hispanic", label: "Hispanic or Latino", kind: "check", full: true },
      { k: "mexican", label: "Mexican", kind: "check", show: showIf("hispanic") }, { k: "puertoRican", label: "Puerto Rican", kind: "check", show: showIf("hispanic") },
      { k: "cuban", label: "Cuban", kind: "check", show: showIf("hispanic") }, { k: "otherHispanic", label: "Other Hispanic or Latino", kind: "check", show: showIf("hispanic") },
      { k: "otherHispanicText", label: "Print origin", kind: "text", wide: true, show: (c) => !!c.b?.demo.hispanic && !!c.b?.demo.otherHispanic, placeholder: "e.g., Argentinean, Colombian, Dominican" },
      { k: "notHispanic", label: "Not Hispanic or Latino", kind: "check", full: true },
      { k: "ethnicityDecline", label: "I do not wish to provide this information", kind: "check", full: true },
    ] },
    { title: "Race", ref: "8", per: "borrower", base: "borrowers.{b}.demo", fields: [
      { k: "amIndian", label: "American Indian or Alaska Native", kind: "check", full: true },
      { k: "amIndianTribe", label: "Print name of enrolled or principal tribe", kind: "text", wide: true, show: showIf("amIndian") },
      { k: "asian", label: "Asian", kind: "check", full: true },
      { k: "asianIndian", label: "Asian Indian", kind: "check", show: showIf("asian") }, { k: "chinese", label: "Chinese", kind: "check", show: showIf("asian") },
      { k: "filipino", label: "Filipino", kind: "check", show: showIf("asian") }, { k: "japanese", label: "Japanese", kind: "check", show: showIf("asian") },
      { k: "korean", label: "Korean", kind: "check", show: showIf("asian") }, { k: "vietnamese", label: "Vietnamese", kind: "check", show: showIf("asian") },
      { k: "otherAsian", label: "Other Asian", kind: "check", show: showIf("asian") },
      { k: "otherAsianText", label: "Print race", kind: "text", wide: true, show: (c) => !!c.b?.demo.asian && !!c.b?.demo.otherAsian, placeholder: "e.g., Hmong, Laotian, Thai, Pakistani, Cambodian" },
      { k: "black", label: "Black or African American", kind: "check", full: true },
      { k: "pacific", label: "Native Hawaiian or Other Pacific Islander", kind: "check", full: true },
      { k: "nativeHawaiian", label: "Native Hawaiian", kind: "check", show: showIf("pacific") }, { k: "guamanian", label: "Guamanian or Chamorro", kind: "check", show: showIf("pacific") },
      { k: "samoan", label: "Samoan", kind: "check", show: showIf("pacific") }, { k: "otherPacific", label: "Other Pacific Islander", kind: "check", show: showIf("pacific") },
      { k: "otherPacificText", label: "Print race", kind: "text", wide: true, show: (c) => !!c.b?.demo.pacific && !!c.b?.demo.otherPacific, placeholder: "e.g., Fijian, Tongan" },
      { k: "white", label: "White", kind: "check", full: true },
      { k: "raceDecline", label: "I do not wish to provide this information", kind: "check", full: true },
    ] },
    { title: "Sex", ref: "8", per: "borrower", base: "borrowers.{b}.demo", fields: [{ k: "sex", label: "Sex", kind: "select", options: P.SEX, req: true }] },
    { title: "To be completed by the financial institution", ref: "8", per: "borrower", base: "borrowers.{b}.demo", fields: [
      { k: "method", label: "The demographic information was provided through", kind: "select", options: P.DEMO_METHOD, req: true, wide: true },
      yn("visualEthnicity", "Was the ethnicity of the borrower collected on the basis of visual observation or surname?", { show: (c) => /^Face-to-Face/.test(c.b?.demo.method ?? ""), req: (c) => /^Face-to-Face/.test(c.b?.demo.method ?? "") }),
      yn("visualSex", "Was the sex of the borrower collected on the basis of visual observation or surname?", { show: (c) => /^Face-to-Face/.test(c.b?.demo.method ?? ""), req: (c) => /^Face-to-Face/.test(c.b?.demo.method ?? "") }),
      yn("visualRace", "Was the race of the borrower collected on the basis of visual observation or surname?", { show: (c) => /^Face-to-Face/.test(c.b?.demo.method ?? ""), req: (c) => /^Face-to-Face/.test(c.b?.demo.method ?? "") }),
    ] },
  ] };
const S9: SectionDef = { id: "s9", label: "9. Loan Originator", form: "Section 9", part: "borrower", groups: [
  { title: "Loan originator information", ref: "9", base: "originator", fields: [
    { k: "orgName", label: "Loan originator organization name", kind: "text", req: true, wide: true },
    { k: "orgAddress", label: "Address", kind: "text", req: true, full: true },
    { k: "orgNmls", label: "Organization NMLSR ID#", kind: "int", req: true }, { k: "orgLicense", label: "State license ID#", kind: "text" },
    { k: "name", label: "Loan originator name", kind: "text", req: true, wide: true },
    { k: "nmls", label: "Loan originator NMLSR ID#", kind: "int", req: true }, { k: "license", label: "State license ID#", kind: "text" },
    { k: "email", label: "Email", kind: "email", req: true, wide: true }, { k: "phone", label: "Phone", kind: "phone", req: true },
    { k: "signed", label: "Loan originator has signed", kind: "check", full: true },
    { k: "date", label: "Date signed", kind: "date", req: (c) => !!c.u.originator.signed, show: (c) => !!c.u.originator.signed },
  ] },
] };

/* ---------- Lender Loan Information L1-L4 ---------- */
const isConstr = (c: Ctx) => !!c.u.l1.construction;
const L1: SectionDef = { id: "l1", label: "L1. Property and Loan Info", form: "Lender Loan Information L1", part: "lender", groups: [
  { title: "Property and loan information", ref: "L1", base: "l1", fields: [
    { k: "communityBorrower", label: "Community property state: at least one borrower lives in a community property state", kind: "check", full: true },
    { k: "communityProperty", label: "Community property state: the property is in a community property state", kind: "check", full: true },
    { k: "contractForDeed", label: "Transaction detail: conversion of contract for deed or land contract", kind: "check", full: true },
    { k: "renovation", label: "Transaction detail: renovation", kind: "check", full: true },
    { k: "construction", label: "Transaction detail: construction-conversion / construction-to-permanent", kind: "check", full: true },
    { k: "constructionClosing", label: "Construction closing", kind: "select", options: P.CONSTRUCTION_CLOSING, req: true, show: isConstr },
    { k: "constructionCosts", label: "Construction / improvement costs", kind: "money", req: true, show: isConstr },
    { k: "lotAcquired", label: "Lot acquired date", kind: "date", req: true, show: isConstr },
    { k: "lotCost", label: "Original cost of lot", kind: "money", req: true, show: isConstr },
    { k: "refiType", label: "Refinance type", kind: "select", options: P.REFI_TYPE, req: true, show: (c) => c.l.purpose === "Refinance" },
    { k: "refiProgram", label: "Refinance program", kind: "select", options: P.REFI_PROGRAM, req: true, show: (c) => c.l.purpose === "Refinance" },
    { k: "refiProgramOther", label: "Refinance program: other (explain)", kind: "text", wide: true, req: true, show: (c) => c.l.purpose === "Refinance" && c.u.l1.refiProgram === "Other" },
    { k: "energyImprovement", label: "Energy improvement: mortgage loan will finance energy-related improvements", kind: "check", full: true },
    { k: "energyLien", label: "Energy improvement: property is currently subject to a lien that could take priority over the first mortgage lien, such as a clean energy lien paid through property taxes (e.g., PACE)", kind: "check", full: true },
    { k: "projectType", label: "Project type", kind: "select", options: P.PROJECT_TYPE, req: true, wide: true },
  ] },
] };
const L2: SectionDef = { id: "l2", label: "L2. Title Information", form: "Lender Loan Information L2", part: "lender", groups: [
  { title: "Title information", ref: "L2", base: "l2", fields: [
    { k: "titleNames", label: "Title to the property will be held in what name(s)", kind: "text", req: true, full: true },
    { k: "titleCurrentNames", label: "For refinance: title to the property is currently held in what name(s)", kind: "text", req: true, full: true, show: (c) => c.l.purpose === "Refinance" },
    { k: "estate", label: "Estate will be held in", kind: "select", options: P.ESTATE, req: true },
    { k: "leaseholdExpires", label: "Leasehold expiration date", kind: "date", req: true, show: (c) => c.u.l2.estate === "Leasehold" },
    { k: "manner", label: "Manner in which title will be held", kind: "select", options: P.TITLE_MANNER, req: true, wide: true },
    { k: "mannerOther", label: "Other (explain)", kind: "text", wide: true, req: true, show: (c) => c.u.l2.manner === "Other" },
    { k: "trustInterVivos", label: "Trust: title will be held by an inter vivos (living) trust", kind: "check", full: true },
    { k: "trustLand", label: "Trust: title will be held by a land trust", kind: "check", full: true },
    { k: "indianLand", label: "Indian Country land tenure", kind: "select", options: P.INDIAN_LAND, req: true, wide: true },
  ] },
] };
const L3: SectionDef = { id: "l3", label: "L3. Mortgage Loan Info", form: "Lender Loan Information L3", part: "lender", groups: [
  { title: "Mortgage loan information", ref: "L3", base: "l3", fields: [
    { k: "mortgageType", label: "Mortgage type applied for", kind: "calc", calc: (c) => mortgageType(c.l), hint: "From the product" },
    { k: "noteRate", label: "Note rate", kind: "calc", calc: (c) => `${c.l.rate.toFixed(3)}%`, hint: "From the lock" },
    { k: "termMonths", label: "Loan term (months)", kind: "calc", calc: (c) => String(termYears(c.l) * 12) },
    { k: "lien", label: "Mortgage lien type", kind: "select", options: P.LIEN, req: true },
    { k: "amortization", label: "Amortization type", kind: "select", options: P.AMORTIZATION, req: true },
    { k: "armInitial", label: "ARM: initial period prior to first adjustment (months)", kind: "int", req: true, show: (c) => c.u.l3.amortization === "Adjustable Rate" },
    { k: "armSubsequent", label: "ARM: subsequent adjustment period (months)", kind: "int", req: true, show: (c) => c.u.l3.amortization === "Adjustable Rate" },
    { k: "amortOther", label: "Amortization: other (explain)", kind: "text", wide: true, req: true, show: (c) => c.u.l3.amortization === "Other" },
  ] },
  { title: "Loan features", ref: "L3", base: "l3", fields: [
    { k: "balloon", label: "Balloon", kind: "check" }, { k: "balloonTerm", label: "Balloon term (months)", kind: "int", req: true, show: (c) => c.u.l3.balloon },
    { k: "interestOnly", label: "Interest only", kind: "check" }, { k: "ioTerm", label: "Interest only term (months)", kind: "int", req: true, show: (c) => c.u.l3.interestOnly },
    { k: "negAm", label: "Negative amortization", kind: "check", full: true },
    { k: "prepay", label: "Prepayment penalty", kind: "check" }, { k: "prepayTerm", label: "Prepayment penalty term (months)", kind: "int", req: true, show: (c) => c.u.l3.prepay },
    { k: "buydown", label: "Temporary interest rate buydown", kind: "check" }, { k: "buydownRate", label: "Initial buydown rate (%)", kind: "pct", req: true, show: (c) => c.u.l3.buydown },
    { k: "featureOther", label: "Other", kind: "check" }, { k: "featureOtherText", label: "Other (explain)", kind: "text", wide: true, req: true, show: (c) => c.u.l3.featureOther },
  ] },
  { title: "Proposed monthly payment for property", ref: "L3", base: "l3", fields: [
    { k: "firstPI", label: "First mortgage (P&I)", kind: "calc", calc: (c) => usd(urlaNumbers(c.l).pi) },
    { k: "subPI", label: "Subordinate lien(s) (P&I)", kind: "calc", calc: (c) => usd(urlaNumbers(c.l).subordinatePI), hint: "From 4b" },
    { k: "hoi", label: "Homeowner's insurance", kind: "money", req: true },
    { k: "supplementalIns", label: "Supplemental property insurance", kind: "money" },
    { k: "taxes", label: "Property taxes", kind: "money", req: true },
    { k: "mi", label: "Mortgage insurance", kind: "calc", calc: (c) => usd(urlaNumbers(c.l).mi), hint: "Estimate until Pricing is built" },
    { k: "dues", label: "Association / project dues (condo, co-op, PUD)", kind: "money" },
    { k: "otherPayment", label: "Other", kind: "money" },
    { k: "total", label: "Total", kind: "calc", calc: (c) => usd(urlaNumbers(c.l).housing) },
  ] },
] };
const n4 = (k: keyof ReturnType<typeof urlaNumbers>) => (c: Ctx) => usd(urlaNumbers(c.l)[k] as number);
const L4: SectionDef = { id: "l4", label: "L4. Qualifying the Borrower", form: "Lender Loan Information L4", part: "lender",
  intro: "Minimum required funds or cash back. Lines in grey are calculated from other parts of the application.",
  groups: [
    { title: "Due from borrower(s)", ref: "L4", base: "l4", fields: [
      { k: "A", label: "A. Sales contract price", kind: "calc", calc: n4("A"), hint: "From 4a" },
      { k: "improvements", label: "B. Improvements, renovations, and repairs", kind: "money" },
      { k: "land", label: "C. Land (if acquired separately)", kind: "money" },
      { k: "payoffMortgages", label: "D. For refinance: balance of mortgage loans on the property to be paid off in the transaction", kind: "money", wide: true, req: true, show: (c) => c.l.purpose === "Refinance" },
      { k: "E", label: "E. Credit cards and other debts paid off", kind: "calc", calc: n4("E"), hint: "Marked paid off in 2c and 3" },
      { k: "closingCosts", label: "F. Borrower closing costs (including prepaid and initial escrow payments)", kind: "money", wide: true, req: true, hint: "Comes from Fees once built" },
      { k: "discountPoints", label: "G. Discount points", kind: "money" },
      { k: "H", label: "H. Total due from borrower(s) (A through G)", kind: "calc", calc: n4("H"), wide: true },
    ] },
    { title: "Total mortgage loans", ref: "L4", base: "l4", fields: [
      { k: "I", label: "I. Loan amount (excluding financed mortgage insurance)", kind: "calc", calc: n4("I"), wide: true },
      { k: "finMI", label: "Financed mortgage insurance", kind: "calc", calc: n4("finMI"), hint: "FHA upfront MIP, VA funding fee or USDA guarantee fee (estimate)" },
      { k: "J", label: "J. Other new mortgage loans on the property", kind: "calc", calc: n4("J"), hint: "From 4b" },
      { k: "K", label: "K. Total mortgage loans (I and J)", kind: "calc", calc: n4("K"), wide: true },
    ] },
    { title: "Total credits", ref: "L4", base: "l4", fields: [
      { k: "sellerCredits", label: "L. Seller credits", kind: "money" },
      { k: "M", label: "M. Other credits", kind: "calc", calc: n4("M"), hint: "Credits in 2b and gifts of equity in 4d" },
      { k: "N", label: "N. Total credits (L and M)", kind: "calc", calc: n4("N"), wide: true },
    ] },
    { title: "Calculation", ref: "L4", base: "l4", fields: [
      { k: "cash", label: "Cash from / to the borrower (H minus K and N)", kind: "calc", wide: true,
        calc: (c) => { const v = urlaNumbers(c.l).cash; return `${usd(Math.abs(v))} ${v >= 0 ? "from" : "to"} the borrower`; },
        hint: "Doesn't include reserves or other funds the lender may require" },
      { k: "liquid", label: "Liquid assets available", kind: "calc", calc: n4("liquid"), hint: "2a (not retirement), 2b assets, gifts not yet deposited" },
    ] },
  ] };
const CONT: SectionDef = { id: "cont", label: "Continuation Sheet", form: "Continuation Sheet", part: "lender", groups: [
  { title: "Additional information", ref: "Continuation", fields: [
    { k: "continuation", label: "Use if you need more space to complete the application. Name the section and borrower each note refers to.", kind: "textarea", full: true },
  ] },
] };

export const URLA_SCHEMA: SectionDef[] = [S1A, S1B, S2, S3, S4, S5, S6, S7, S8, S9, L1, L2, L3, L4, CONT];
export const sectionById = (id: SectionId) => URLA_SCHEMA.find((s) => s.id === id)!;

/* ---------- walking the schema ---------- */
export const resolve = (base: string | undefined, bi?: number) => (base ?? "").replace("{b}", String(bi ?? 0));
export const join = (...p: (string | undefined)[]) => p.filter(Boolean).join(".");
export const optsOf = (f: FieldDef, c: Ctx): readonly string[] => (typeof f.options === "function" ? f.options(c) : f.options ?? []);
const isReq = (f: FieldDef, c: Ctx) => (typeof f.req === "function" ? f.req(c) : !!f.req);
const shown = (f: FieldDef, c: Ctx) => !f.show || f.show(c);

/** Expand a group into its concrete instances (one per borrower for per-borrower groups). */
export function instances(l: Loan, g: GroupDef): Ctx[] {
  const u = l.urla;
  if (g.per === "borrower") return u.borrowers.map((b, bi) => ({ l, u, b, bi }));
  return [{ l, u }];
}

/* ---------- checks ---------- */
export interface UrlaIssue { section: SectionId; path: string; message: string; kind: "missing" | "invalid" | "conflict" }
const FMT: Partial<Record<Kind, [RegExp, string]>> = {
  date: [/^(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\/(19|20)\d{2}$/, "Use MM/DD/YYYY."],
  phone: [/^\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$/, "Enter a 10-digit phone number."],
  email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address."],
  zip: [/^\d{5}(-\d{4})?$/, "ZIP must be 5 digits."],
  money: [/^\$?\s*-?[\d,]*(\.\d{0,2})?$/, "Enter a dollar amount, like 1,250.00."],
  int: [/^\d{1,7}$/, "Enter a whole number."],
  pct: [/^\d{1,2}(\.\d{1,3})?%?$/, "Enter a rate, like 5.125."],
  last4: [/^\d{4}$/, "Enter the last 4 digits only."],
  ssn: [/^\d{4}$/, "Enter the 9-digit SSN or ITIN."],
};
function checkField(out: UrlaIssue[], sid: SectionId, f: FieldDef, path: string, c: Ctx, who: string) {
  if (f.kind === "calc" || !shown(f, c)) return;
  const v = getPath(c.u, path);
  if (typeof v !== "string") return;
  const t = v.trim();
  if (!t) { if (isReq(f, c)) out.push({ section: sid, path, message: `${who}${f.kind === "yn" ? "Answer" : "Enter"}: ${f.label.replace(/\?.*$/, "?").slice(0, 90)}`, kind: "missing" }); return; }
  if (f.kind === "state" && !P.STATES.includes(t.toUpperCase())) out.push({ section: sid, path, message: `${who}${f.label}: use the 2-letter state code.`, kind: "invalid" });
  const fm = FMT[f.kind];
  if (fm && !fm[0].test(t)) out.push({ section: sid, path, message: `${who}${f.label}: ${fm[1]}`, kind: "invalid" });
}
function checkList(out: UrlaIssue[], sid: SectionId, ld: ListDef, listPath: string, c: Ctx, who: string) {
  const rows = (getAt(c.u, listPath) as Record<string, unknown>[]) ?? [];
  rows.forEach((row, ri) => {
    const rc: Ctx = { ...c, row, ri };
    const label = ld.titleOf ? ld.titleOf(rc) : `${ld.noun[0].toUpperCase()}${ld.noun.slice(1)} ${ri + 1}`;
    ld.cols.forEach((f) => checkField(out, sid, f, `${listPath}.${ri}.${f.k}`, rc, `${who}${label}: `));
    if (ld.sub) checkList(out, sid, ld.sub.list, `${listPath}.${ri}.${ld.sub.list.k}`, rc, `${who}${label}, `);
  });
}

/** Everything missing, mistyped or inconsistent on the 1003. `asOf` is today's date for age checks. */
export function urlaIssues(l: Loan, asOf: Date): UrlaIssue[] {
  const out: UrlaIssue[] = [], u = l.urla;
  for (const s of URLA_SCHEMA) for (const g of s.groups) for (const c of instances(l, g)) {
    if (g.show && !g.show(c)) continue;
    const base = resolve(g.base, c.bi);
    const who = g.per === "borrower" && u.borrowers.length > 1 ? `${shortName(c.b!, c.bi!)}: ` : "";
    if (g.dna && getPath(u, join(base, g.dna.k)) === true) continue;
    if (g.fields) g.fields.forEach((f) => checkField(out, s.id, f, join(base, f.k), c, who));
    if (g.list) {
      const lp = join(base, g.list.k), rows = (getAt(u, lp) as unknown[]) ?? [];
      if (g.dna && !rows.length) out.push({ section: s.id, path: join(base, g.dna.k), message: `${who}${g.title.replace(/ \(.*\)$/, "")}: add ${/^[aeiou]/i.test(g.list.noun) ? "an" : "a"} ${g.list.noun} or check "${g.dna.label}".`, kind: "missing" });
      checkList(out, s.id, g.list, lp, c, who);
    }
  }

  // Rules that span fields
  const n = urlaNumbers(l);
  u.borrowers.forEach((b, i) => {
    const who = u.borrowers.length > 1 ? `${shortName(b, i)}: ` : "", bp = `borrowers.${i}`;
    const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(b.dob.trim());
    if (m) {
      const [mm, dd, yy] = [+m[1], +m[2], +m[3]];
      const age = asOf.getFullYear() - yy - (asOf.getMonth() + 1 < mm || (asOf.getMonth() + 1 === mm && asOf.getDate() < dd) ? 1 : 0);
      if (age < 18) out.push({ section: "s1a", path: `${bp}.dob`, message: `${who}Borrower must be at least 18.`, kind: "invalid" });
    }
    if (!b.jobsDna && b.jobs.length === 0) out.push({ section: "s1b", path: `${bp}.jobsDna`, message: `${who}Add current employment or check "Does not apply".`, kind: "missing" });
    // two-year employment history
    const months = (d: string) => { const x = /^(\d\d)\/\d\d\/(\d{4})$/.exec(d.trim()); return x ? +x[2] * 12 + +x[1] : null; };
    const nowM = asOf.getFullYear() * 12 + asOf.getMonth() + 1;
    const cur = b.jobsDna ? 0 : Math.max(0, ...b.jobs.map((j) => { const s = months(j.startDate); return s == null ? 0 : nowM - s; }));
    const prev = b.prevJobsDna ? 0 : b.prevJobs.reduce((s, j) => { const a = months(j.startDate), z = months(j.endDate); return s + (a != null && z != null ? Math.max(0, z - a) : 0); }, 0);
    if (!b.jobsDna && b.jobs.length && cur < 24 && cur + prev < 24) out.push({ section: "s1b", path: `${bp}.prevJobsDna`, message: `${who}Less than 2 years of employment history listed. Add previous employment.`, kind: "conflict" });
    if (b.decl.A === "Yes" && u.property.occupancy !== "Primary Residence" && u.property.occupancy !== "FHA Secondary Residence")
      out.push({ section: "s5", path: `${bp}.decl.A`, message: `${who}Declaration A says the borrower will live in the property, but occupancy is "${u.property.occupancy}".`, kind: "conflict" });
    if (b.decl.A === "No" && u.property.occupancy === "Primary Residence")
      out.push({ section: "s5", path: `${bp}.decl.A`, message: `${who}Declaration A says the borrower won't live in the property, but occupancy is "Primary Residence".`, kind: "conflict" });
    if (b.decl.M === "Yes" && !Object.values(b.bankruptcy).some(Boolean)) out.push({ section: "s5", path: `${bp}.bankruptcy.ch7`, message: `${who}Pick the bankruptcy type(s).`, kind: "missing" });
    if (b.military.served === "Yes" && !(b.military.active || b.military.retired || b.military.reserve || b.military.survivingSpouse))
      out.push({ section: "s7", path: `${bp}.military.active`, message: `${who}Check at least one military service status.`, kind: "missing" });
    const d = b.demo;
    if (!(d.hispanic || d.notHispanic || d.ethnicityDecline)) out.push({ section: "s8", path: `${bp}.demo.hispanic`, message: `${who}Ethnicity: check at least one box (including "I do not wish to provide").`, kind: "missing" });
    if (!(d.amIndian || d.asian || d.black || d.pacific || d.white || d.raceDecline)) out.push({ section: "s8", path: `${bp}.demo.amIndian`, message: `${who}Race: check at least one box (including "I do not wish to provide").`, kind: "missing" });
    if (!b.ack.signed) out.push({ section: "s6", path: `${bp}.ack.signed`, message: `${who}Section 6 isn't signed yet.`, kind: "missing" });
  });
  if (n.income <= 0) out.push({ section: "s1b", path: "borrowers.0.jobs", message: "No income entered for any borrower.", kind: "missing" });
  if (n.ltvBasis && l.amount > n.ltvBasis) out.push({ section: "s4", path: "property.value", message: `The loan amount is more than the ${l.purpose === "Purchase" ? "lower of the sales price and value" : "property value"}.`, kind: "conflict" });
  if (n.cash > 0 && n.liquid < n.cash) out.push({ section: "l4", path: "l4.closingCosts", message: `Liquid assets (${usd(n.liquid)}) don't cover the ${usd(n.cash)} due from the borrower.`, kind: "conflict" });
  if (l.purpose === "Refinance" && !u.reoDna && u.reo.length === 0) out.push({ section: "s3", path: "reoDna", message: "On a refinance, list the property being refinanced in Section 3.", kind: "missing" });
  return out;
}

/** "Yes" answers that need a letter of explanation: any 5b Yes, and 5a B to E. */
export function declarationFlags(l: Loan): { borrower: string; k: string; q: string }[] {
  return l.urla.borrowers.flatMap((b, i) => P.DECLARATIONS.filter((q) => !q.expectYes && b.decl[q.k] === "Yes").map((q) => ({ borrower: shortName(b, i), k: q.k, q: q.q })));
}

/** Plain-English name of a field, for the activity log. */
export function fieldLabel(l: Loan, path: string): string {
  const u = l.urla;
  for (const s of URLA_SCHEMA) for (const g of s.groups) for (const c of instances(l, g)) {
    const base = resolve(g.base, c.bi);
    const who = g.per === "borrower" ? `${shortName(c.b!, c.bi!)}, ` : "";
    if (g.dna && join(base, g.dna.k) === path) return `${who}${g.title.replace(/ \(.*\)$/, "")}: ${g.dna.label}`;
    for (const f of g.fields ?? []) if (join(base, f.k) === path) return `${s.form.split(" ")[0] === "Lender" ? g.ref : s.label.split(".")[0]} · ${who}${f.label.slice(0, 70)}`;
    if (g.list) {
      const lp = join(base, g.list.k);
      const m = path.startsWith(lp + ".") ? path.slice(lp.length + 1).split(".") : null;
      if (m) {
        const ri = +m[0], f = g.list.cols.find((x) => x.k === m[1]);
        if (f && m.length === 2) return `${g.ref} · ${who}${g.list.noun} ${ri + 1}: ${f.label}`;
        if (g.list.sub && m[1] === g.list.sub.list.k) { const sf = g.list.sub.list.cols.find((x) => x.k === m[3]); return `${g.ref} · ${who}${g.list.noun} ${ri + 1}, mortgage ${+m[2] + 1}: ${sf?.label ?? m[3]}`; }
      }
    }
  }
  void u;
  return path;
}

export const issuesBySection = (issues: UrlaIssue[]) =>
  Object.fromEntries(URLA_SCHEMA.map((s) => [s.id, issues.filter((x) => x.section === s.id)])) as Record<SectionId, UrlaIssue[]>;

/** Total number of fields on the form (each borrower's fields counted once), for the coverage note. */
export function fieldCount(): number {
  const count = (ld: ListDef): number => ld.cols.length + (ld.sub ? count(ld.sub.list) : 0);
  return URLA_SCHEMA.reduce((s, sec) => s + sec.groups.reduce((t, g) => t + (g.fields?.length ?? 0) + (g.list ? count(g.list) : 0) + (g.dna ? 1 : 0), 0), 0);
}
