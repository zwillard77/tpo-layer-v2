/**
 * MISMO 3.4 (the ULAD / URLA 2021 data standard): import a loan file into a new-loan draft, and export a loan.
 *
 * Element names follow the MISMO 3.4 reference model as used by the Fannie Mae/Freddie Mac ULAD specification.
 * UNVERIFIED against real LOS exports: test with sample files from the LOSs brokers use (Encompass, Arive,
 * LendingPad, Calyx, BytePro) and adjust. Only the parts of the 1003 that TPO Layer keeps are read; anything
 * else is listed in the import notes. Full SSNs are never kept: only the last 4 digits.
 */
import { XMLParser } from "fast-xml-parser";
import type { Channel, Loan, Purpose, Urla, UrlaBorrower } from "./types";
import { blankBorrower, blankJob, fullName } from "../domain/urla";
import { PRODUCTS } from "../pricing/products";
import { blankUrla, type NewLoanDraft } from "./register";

/* ---------- reading ---------- */
type X = Record<string, unknown>;
const arr = <T = X>(v: unknown): T[] => (v == null ? [] : Array.isArray(v) ? (v as T[]) : [v as T]);
const get = (o: unknown, path: string): unknown => path.split("/").reduce<unknown>((a, k) => (a == null ? a : Array.isArray(a) ? (a[0] as X)?.[k] : (a as X)[k]), o);
const txt = (o: unknown, path: string) => { const v = get(o, path); const s = v == null ? "" : typeof v === "object" ? String((v as X)["#text"] ?? "") : String(v); return s.trim(); };
const num = (o: unknown, path: string) => Number(txt(o, path).replace(/[$,]/g, "")) || 0;
const money = (v: number) => (v ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "");
const mdy = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return m ? `${m[2]}/${m[3]}/${m[1]}` : ""; };
const yes = (o: unknown, path: string) => /^true$/i.test(txt(o, path));

const MORTGAGE_TYPE: Record<string, string> = { Conventional: "Conventional", FHA: "FHA", VA: "VA", USDARuralDevelopment: "USDA-RD" };
const OCCUPANCY: Record<string, string> = { PrimaryResidence: "Primary Residence", SecondHome: "Second Home", Investment: "Investment Property" };
const ASSET: Record<string, string> = { CheckingAccount: "Checking", SavingsAccount: "Savings", MoneyMarketFund: "Money Market", CertificateOfDepositTimeDeposit: "Certificate of Deposit",
  MutualFund: "Mutual Fund", Stock: "Stocks", StockOptions: "Stock Options", Bond: "Bonds", RetirementFund: "Retirement (e.g., 401k, IRA)", BridgeLoanNotDeposited: "Bridge Loan Proceeds",
  IndividualDevelopmentAccount: "Individual Development Account", TrustAccount: "Trust Account", LifeInsurance: "Cash Value of Life Insurance" };
const LIAB: Record<string, string> = { Revolving: "Revolving", Installment: "Installment", Open30DayChargeAccount: "Open 30-Day", Lease: "Lease", Other: "Other" };
const INCOME: Record<string, keyof Pick<UrlaBorrower["jobs"][number], "base" | "overtime" | "bonus" | "commission" | "military" | "other">> = {
  Base: "base", Overtime: "overtime", Bonus: "bonus", Commissions: "commission", MilitaryBasePay: "military", MilitaryClothesAllowance: "military", MilitaryCombatPay: "military",
  MilitaryFlightPay: "military", MilitaryHazardPay: "military", MilitaryOverseasPay: "military", MilitaryPropPay: "military", MilitaryQuartersAllowance: "military",
  MilitaryRationsAllowance: "military", MilitaryVariableHousingAllowance: "military", Tips: "other", Other: "other",
};

export interface MismoImport { draft: NewLoanDraft; warnings: string[] }

/** Parse a MISMO 3.4 XML file into a draft. Throws with a plain-English message if it isn't one. */
export function importMismo(xml: string, fileName = ""): MismoImport {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, trimValues: true });
  let doc: X;
  try { doc = parser.parse(xml) as X; } catch { throw new Error("That file isn't valid XML."); }
  const msg = doc.MESSAGE as X | undefined;
  if (!msg) throw new Error("That XML file isn't a MISMO message (no MESSAGE element).");
  const ver = String((msg as X)["@MISMOReferenceModelIdentifier"] ?? (msg as X)["@MISMOVersionID"] ?? "");
  const deal = get(msg, "DEAL_SETS/DEAL_SET/DEALS/DEAL") as X | undefined;
  if (!deal) throw new Error("No loan found in the file (DEAL_SETS/DEAL_SET/DEALS/DEAL is missing).");
  const warnings: string[] = [], notes: string[] = [];
  if (ver && !/^3\.4/.test(ver)) warnings.push(`The file says MISMO ${ver}. This import expects 3.4; check the results.`);

  const loans = arr(get(deal, "LOANS/LOAN"));
  const loan = loans.find((x) => /SubjectLoan/i.test(String(x["@LoanRoleType"] ?? ""))) ?? loans[0];
  if (!loan) throw new Error("No subject loan found in the file.");
  const urla = blankUrla();

  // loan terms
  const amount = num(loan, "TERMS_OF_LOAN/BaseLoanAmount") || num(loan, "TERMS_OF_LOAN/NoteAmount");
  const purpose: Purpose = /Refinance/i.test(txt(loan, "TERMS_OF_LOAN/LoanPurposeType")) ? "Refinance" : "Purchase";
  const mType = MORTGAGE_TYPE[txt(loan, "TERMS_OF_LOAN/MortgageType")] ?? "Conventional";
  const rate = num(loan, "TERMS_OF_LOAN/NoteRatePercent");
  const months = num(loan, "MATURITY/MATURITY_RULE/LoanMaturityPeriodCount") || num(loan, "AMORTIZATION/AMORTIZATION_RULE/LoanAmortizationPeriodCount") || 360;
  const years = months > 60 ? Math.round(months / 12) : months;
  if (!/Fixed/i.test(txt(loan, "AMORTIZATION/AMORTIZATION_RULE/AmortizationType") || "Fixed")) warnings.push("The loan isn't fixed-rate; TPO Layer's sample products are all fixed. Pick the closest product.");
  const prod = PRODUCTS.filter((p) => p.type === mType && p.type !== "Jumbo").sort((a, b) => Math.abs(a.term - years) - Math.abs(b.term - years))[0] ?? PRODUCTS[0];
  const cashOut = txt(loan, "REFINANCE/RefinanceCashOutDeterminationType");
  if (purpose === "Refinance") urla.l1.refiType = cashOut === "CashOut" ? "Cash Out" : cashOut === "NoCashOut" ? "No Cash Out" : "Limited Cash Out";
  urla.lenderLoanNo = arr(get(loan, "LOAN_IDENTIFIERS/LOAN_IDENTIFIER")).map((i) => txt(i, "LoanIdentifier")).find(Boolean) ?? "";
  for (const h of arr(get(loan, "HOUSING_EXPENSES/HOUSING_EXPENSE"))) {
    if (!/Proposed/i.test(txt(h, "HousingExpenseTimingType") || "Proposed")) continue;
    const t = txt(h, "HousingExpenseType"), v = money(num(h, "HousingExpensePaymentAmount"));
    if (t === "HomeownersInsurance") urla.l3.hoi = v; else if (t === "RealEstateTax") urla.l3.taxes = v;
    else if (/HomeownersAssociationDues/.test(t)) urla.l3.dues = v; else if (t === "SupplementalPropertyInsurance") urla.l3.supplementalIns = v;
  }

  // subject property
  const prop = get(deal, "COLLATERALS/COLLATERAL/SUBJECT_PROPERTY") as X | undefined;
  if (prop) {
    const p = urla.property, a = get(prop, "ADDRESS");
    Object.assign(p, { street: txt(a, "AddressLineText"), unit: txt(a, "AddressUnitIdentifier"), city: txt(a, "CityName"), state: txt(a, "StateCode"), zip: txt(a, "PostalCode"), county: txt(a, "CountyName") });
    p.units = txt(prop, "PROPERTY_DETAIL/FinancedUnitCount") || "1";
    p.occupancy = OCCUPANCY[txt(prop, "PROPERTY_DETAIL/PropertyUsageType")] ?? "Primary Residence";
    p.value = money(num(prop, "PROPERTY_DETAIL/PropertyEstimatedValueAmount") || num(prop, "PROPERTY_VALUATIONS/PROPERTY_VALUATION/PROPERTY_VALUATION_DETAIL/PropertyValuationAmount"));
    p.salesPrice = money(num(prop, "SALES_CONTRACTS/SALES_CONTRACT/SALES_CONTRACT_DETAIL/SalesContractAmount"));
    if (purpose === "Purchase" && !p.value) p.value = p.salesPrice;
    p.mixedUse = yes(prop, "PROPERTY_DETAIL/PropertyMixedUsageIndicator") ? "Yes" : "No";
    p.manufactured = /Manufactured/i.test(txt(prop, "PROPERTY_DETAIL/ConstructionMethodType")) ? "Yes" : "No";
    const legal = txt(prop, "PROPERTY_DETAIL/ProjectLegalStructureType"), pud = yes(prop, "PROPERTY_DETAIL/PUDIndicator");
    urla.l1.projectType = /Condominium/i.test(legal) ? "Condominium" : /Cooperative/i.test(legal) ? "Cooperative" : pud ? "Planned Unit Development (PUD)" : "Property is not located in a project";
  } else warnings.push("No subject property in the file. Enter the address by hand.");

  // parties: borrowers and the loan originator
  const parties = arr(get(deal, "PARTIES/PARTY"));
  const roleOf = (p: X) => arr(get(p, "ROLES/ROLE")).map((r) => txt(r, "ROLE_DETAIL/PartyRoleType"));
  const borrowers: UrlaBorrower[] = [];
  let lo = "", fico = 0;
  for (const p of parties) {
    const roles = roleOf(p), name = get(p, "INDIVIDUAL/NAME");
    if (roles.includes("LoanOriginator")) lo = [txt(name, "FirstName"), txt(name, "LastName")].filter(Boolean).join(" ") || txt(get(p, "LEGAL_ENTITY"), "LEGAL_ENTITY_DETAIL/FullName");
    if (roles.includes("LoanOriginationCompany")) urla.originator.orgName = txt(get(p, "LEGAL_ENTITY"), "LEGAL_ENTITY_DETAIL/FullName");
    if (!roles.includes("Borrower")) continue;
    const role = arr(get(p, "ROLES/ROLE")).find((r) => txt(r, "ROLE_DETAIL/PartyRoleType") === "Borrower")!, br = get(role, "BORROWER") as X;
    const b = blankBorrower();
    Object.assign(b, { first: txt(name, "FirstName"), middle: txt(name, "MiddleName"), last: txt(name, "LastName"), suffix: txt(name, "SuffixName") });
    const ssn = arr(get(p, "TAXPAYER_IDENTIFIERS/TAXPAYER_IDENTIFIER")).map((t) => txt(t, "TaxpayerIdentifierValue").replace(/\D/g, "")).find(Boolean) ?? "";
    b.ssnLast4 = ssn.slice(-4);
    b.dob = mdy(txt(br, "BORROWER_DETAIL/BorrowerBirthDate"));
    b.marital = ({ Married: "Married", Separated: "Separated", Unmarried: "Unmarried" } as Record<string, string>)[txt(br, "BORROWER_DETAIL/MaritalStatusType")] ?? "";
    b.dependentsCount = txt(br, "BORROWER_DETAIL/DependentCount");
    b.citizenship = ({ USCitizen: "U.S. Citizen", PermanentResidentAlien: "Permanent Resident Alien", NonPermanentResidentAlien: "Non-Permanent Resident Alien" } as Record<string, string>)[txt(br, "DECLARATION/DECLARATION_DETAIL/CitizenshipResidencyType")] ?? "";
    for (const cp of arr(get(p, "INDIVIDUAL/CONTACT_POINTS/CONTACT_POINT"))) {
      const email = txt(cp, "CONTACT_POINT_EMAIL/ContactPointEmailValue"), phone = txt(cp, "CONTACT_POINT_TELEPHONE/ContactPointTelephoneValue");
      if (email && !b.email) b.email = email;
      if (phone) { const ph = phone.replace(/\D/g, "").replace(/^(\d{3})(\d{3})(\d{4}).*/, "($1) $2-$3"); if (/Mobile/i.test(txt(cp, "CONTACT_POINT_DETAIL/ContactPointRoleType"))) b.cellPhone = ph; else if (!b.homePhone) b.homePhone = ph; }
    }
    for (const r of arr(get(br, "RESIDENCES/RESIDENCE"))) {
      if (!/Current/i.test(txt(r, "RESIDENCE_DETAIL/BorrowerResidencyType"))) continue;
      const a = get(r, "ADDRESS"), mo = num(r, "RESIDENCE_DETAIL/BorrowerResidencyDurationMonthsCount");
      Object.assign(b.current, { street: txt(a, "AddressLineText"), unit: txt(a, "AddressUnitIdentifier"), city: txt(a, "CityName"), state: txt(a, "StateCode"), zip: txt(a, "PostalCode"),
        years: mo ? String(Math.floor(mo / 12)) : "", months: mo ? String(mo % 12) : "", housing: ({ Own: "Own", Rent: "Rent", LivingRentFree: "No primary housing expense" } as Record<string, string>)[txt(r, "RESIDENCE_DETAIL/BorrowerResidencyBasisType")] ?? "",
        rent: money(num(r, "LANDLORD/LANDLORD_DETAIL/MonthlyRentAmount")) });
    }
    // employment and income
    b.jobs = [];
    for (const e of arr(get(br, "EMPLOYERS/EMPLOYER"))) {
      const em = get(e, "EMPLOYMENT"), a = get(e, "ADDRESS");
      if (/Prior|Previous/i.test(txt(em, "EmploymentStatusType"))) continue;
      const j = blankJob();
      Object.assign(j, { employer: txt(e, "LEGAL_ENTITY/LEGAL_ENTITY_DETAIL/FullName"), street: txt(a, "AddressLineText"), city: txt(a, "CityName"), state: txt(a, "StateCode"), zip: txt(a, "PostalCode"),
        position: txt(em, "EmploymentPositionDescription"), startDate: mdy(txt(em, "EmploymentStartDate")), selfEmployed: yes(em, "EmploymentBorrowerSelfEmployedIndicator") });
      b.jobs.push(j);
    }
    for (const it of arr(get(br, "CURRENT_INCOME/CURRENT_INCOME_ITEMS/CURRENT_INCOME_ITEM"))) {
      const d = get(it, "CURRENT_INCOME_ITEM_DETAIL"), key = INCOME[txt(d, "IncomeType")], amt = num(d, "CurrentIncomeMonthlyTotalAmount");
      if (!amt) continue;
      if (yes(d, "EmploymentIncomeIndicator") && key) {
        if (!b.jobs.length) b.jobs.push(blankJob());
        const j = b.jobs[0]; j[key] = money(n2(j[key]) + amt);
      } else { b.otherIncomeDna = false; b.otherIncome.push({ source: txt(d, "IncomeType").replace(/([a-z])([A-Z])/g, "$1 $2"), amount: money(amt) }); }
    }
    if (!b.jobs.length) { b.jobsDna = true; b.jobs = [blankJob()]; }
    if (b.jobs.length > 1) notes.push(`${b.first} ${b.last}: income with no employer link was put on the first employer.`);
    for (const cs of arr(get(br, "CREDIT_SCORES/CREDIT_SCORE"))) { const s = num(cs, "CREDIT_SCORE_DETAIL/CreditScoreValue"); if (s && (!fico || s < fico)) fico = s; }
    borrowers.push(b);
  }
  if (!borrowers.length) throw new Error("No borrower found in the file.");
  urla.borrowers = borrowers.slice(0, 4);
  if (borrowers.length > 4) warnings.push(`The file has ${borrowers.length} borrowers; TPO Layer keeps the first 4.`);

  // assets and liabilities (owner: the first borrower; MISMO links them to owners with relationships, not read yet)
  const owner = fullName(urla.borrowers[0]);
  for (const a of arr(get(deal, "ASSETS/ASSET"))) {
    if (get(a, "OWNED_PROPERTY")) { notes.push("Real estate owned (section 3) isn't imported yet: enter it on the 1003."); continue; }
    const d = get(a, "ASSET_DETAIL"), t = txt(d, "AssetType"), v = num(d, "AssetCashOrMarketValueAmount");
    if (t === "EarnestMoney" || t === "GiftOfCash" || t === "GiftOfPropertyEquity" || t === "Grant") {
      if (t === "EarnestMoney") { urla.otherAssetsDna = false; urla.otherAssets.push({ owner, type: "Earnest Money", value: money(v) }); }
      else { urla.giftsDna = false; urla.gifts.push({ type: t === "Grant" ? "Grant" : t === "GiftOfPropertyEquity" ? "Gift of Equity" : "Cash Gift", deposited: "", source: "", value: money(v) }); }
      continue;
    }
    if (!ASSET[t]) { notes.push(`An asset of type ${t || "(none)"} wasn't imported: enter it on the 1003.`); continue; }
    urla.assets.push({ owner, type: ASSET[t], institution: txt(a, "ASSET_HOLDER/NAME/FullName"), account: txt(d, "AssetAccountIdentifier").slice(-4), value: money(v) });
  }
  for (const li of arr(get(deal, "LIABILITIES/LIABILITY"))) {
    const d = get(li, "LIABILITY_DETAIL"), lt = txt(d, "LiabilityType");
    if (/Mortgage|HELOC/i.test(lt)) { notes.push(`A ${lt} liability belongs with real estate owned (section 3): enter it there.`); continue; }
    urla.liabilities.push({ owner, type: LIAB[lt] ?? "Other", creditor: txt(li, "LIABILITY_HOLDER/NAME/FullName"), account: txt(d, "LiabilityAccountIdentifier").slice(-4),
      balance: money(num(d, "LiabilityUnpaidBalanceAmount")), payoff: yes(d, "LiabilityPayoffStatusIndicator"), payment: money(num(d, "LiabilityMonthlyPaymentAmount")) });
  }
  urla.assetsDna = !urla.assets.length; urla.liabilitiesDna = !urla.liabilities.length;
  if (urla.borrowers.length > 1 && (urla.assets.length || urla.liabilities.length)) notes.push(`Assets and debts are assigned to ${owner}; change the owner on the 1003 where needed.`);
  if (urla.borrowers.some((b) => b.ssnLast4)) notes.push("Only the last 4 digits of each SSN were kept.");
  notes.push("Declarations, demographic information and military service aren't imported yet: complete them on the 1003.");

  const draft: NewLoanDraft = {
    source: "MISMO 3.4", fileName, channel: "Wholesale", purpose, productId: prod.id, amount, rate, loanOfficer: lo, fico: fico || undefined, urla,
    notes: [`Read ${urla.borrowers.length} borrower${urla.borrowers.length > 1 ? "s" : ""}, the subject property, ${urla.assets.length} asset${urla.assets.length === 1 ? "" : "s"} and ${urla.liabilities.length} liabilit${urla.liabilities.length === 1 ? "y" : "ies"}.`, ...notes],
  };
  if (!lo) warnings.push("No loan originator in the file. Enter one.");
  if (!amount) warnings.push("No loan amount in the file. Enter one.");
  return { draft, warnings };
}
const n2 = (s: string) => Number(String(s).replace(/[$,]/g, "")) || 0;

/* ---------- writing ---------- */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const el = (tag: string, v: string | number | undefined | null) => (v === "" || v == null ? "" : `<${tag}>${esc(String(v))}</${tag}>`);
const amt = (s: string) => { const v = n2(s); return v ? v.toFixed(2) : ""; };
const iso = (mdyS: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(mdyS); return m ? `${m[3]}-${m[1]}-${m[2]}` : ""; };
const REV = <T extends Record<string, string>>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k])) as Record<string, string>;

/** Export the loan as a MISMO 3.4 file (the parts TPO Layer keeps). Full SSNs aren't stored, so only a masked value is written. */
export function exportMismo(l: Loan): string {
  const u: Urla = l.urla, p = u.property, prod = PRODUCTS.find((x) => x.id === l.productId);
  const mt = REV(MORTGAGE_TYPE)[prod?.type === "Jumbo" ? "Conventional" : prod?.type ?? "Conventional"] ?? "Conventional";
  const occ = REV(OCCUPANCY)[p.occupancy] ?? "PrimaryResidence", aRev = REV(ASSET), lRev = REV(LIAB);
  const addrX = (a: { street: string; unit?: string; city: string; state: string; zip: string; county?: string }) =>
    `<ADDRESS>${el("AddressLineText", a.street)}${el("AddressUnitIdentifier", a.unit)}${el("CityName", a.city)}${el("CountyName", a.county)}${el("PostalCode", a.zip)}${el("StateCode", a.state)}</ADDRESS>`;
  const income = (b: UrlaBorrower) => b.jobs.flatMap((j) => (["base", "overtime", "bonus", "commission"] as const).filter((k) => n2(j[k]) > 0).map((k) =>
    `<CURRENT_INCOME_ITEM><CURRENT_INCOME_ITEM_DETAIL><CurrentIncomeMonthlyTotalAmount>${n2(j[k]).toFixed(2)}</CurrentIncomeMonthlyTotalAmount><EmploymentIncomeIndicator>true</EmploymentIncomeIndicator><IncomeType>${{ base: "Base", overtime: "Overtime", bonus: "Bonus", commission: "Commissions" }[k]}</IncomeType></CURRENT_INCOME_ITEM_DETAIL></CURRENT_INCOME_ITEM>`))
    .concat(b.otherIncome.filter((o) => n2(o.amount) > 0).map((o) => `<CURRENT_INCOME_ITEM><CURRENT_INCOME_ITEM_DETAIL><CurrentIncomeMonthlyTotalAmount>${n2(o.amount).toFixed(2)}</CurrentIncomeMonthlyTotalAmount><EmploymentIncomeIndicator>false</EmploymentIncomeIndicator><IncomeType>Other</IncomeType></CURRENT_INCOME_ITEM_DETAIL></CURRENT_INCOME_ITEM>`)).join("");
  const borrowersX = u.borrowers.map((b, i) => `<PARTY SequenceNumber="${i + 1}"><INDIVIDUAL>${b.email || b.cellPhone || b.homePhone ? `<CONTACT_POINTS>${b.email ? `<CONTACT_POINT><CONTACT_POINT_EMAIL><ContactPointEmailValue>${esc(b.email)}</ContactPointEmailValue></CONTACT_POINT_EMAIL></CONTACT_POINT>` : ""}${b.cellPhone ? `<CONTACT_POINT><CONTACT_POINT_TELEPHONE><ContactPointTelephoneValue>${b.cellPhone.replace(/\D/g, "")}</ContactPointTelephoneValue></CONTACT_POINT_TELEPHONE><CONTACT_POINT_DETAIL><ContactPointRoleType>Mobile</ContactPointRoleType></CONTACT_POINT_DETAIL></CONTACT_POINT>` : ""}</CONTACT_POINTS>` : ""}<NAME>${el("FirstName", b.first)}${el("LastName", b.last)}${el("MiddleName", b.middle)}${el("SuffixName", b.suffix)}</NAME></INDIVIDUAL>`
    + `<ROLES><ROLE><BORROWER><BORROWER_DETAIL>${el("BorrowerBirthDate", iso(b.dob))}${el("DependentCount", b.dependentsCount)}${el("MaritalStatusType", b.marital)}</BORROWER_DETAIL>`
    + (n2(b.jobs.reduce((s, j) => String(n2(s) + n2(j.base) + n2(j.overtime) + n2(j.bonus) + n2(j.commission)), "0")) || b.otherIncome.length ? `<CURRENT_INCOME><CURRENT_INCOME_ITEMS>${income(b)}</CURRENT_INCOME_ITEMS></CURRENT_INCOME>` : "")
    + `<EMPLOYERS>${b.jobs.filter((j) => j.employer).map((j) => `<EMPLOYER>${addrX(j)}<EMPLOYMENT>${el("EmploymentBorrowerSelfEmployedIndicator", j.selfEmployed ? "true" : "false")}${el("EmploymentPositionDescription", j.position)}${el("EmploymentStartDate", iso(j.startDate))}<EmploymentStatusType>Current</EmploymentStatusType></EMPLOYMENT><LEGAL_ENTITY><LEGAL_ENTITY_DETAIL>${el("FullName", j.employer)}</LEGAL_ENTITY_DETAIL></LEGAL_ENTITY></EMPLOYER>`).join("")}</EMPLOYERS>`
    + `<RESIDENCES><RESIDENCE>${addrX(b.current)}<RESIDENCE_DETAIL>${el("BorrowerResidencyBasisType", ({ Own: "Own", Rent: "Rent", "No primary housing expense": "LivingRentFree" } as Record<string, string>)[b.current.housing])}${el("BorrowerResidencyDurationMonthsCount", (n2(b.current.years) * 12 + n2(b.current.months)) || "")}<BorrowerResidencyType>Current</BorrowerResidencyType></RESIDENCE_DETAIL></RESIDENCE></RESIDENCES>`
    + `</BORROWER><ROLE_DETAIL><PartyRoleType>Borrower</PartyRoleType></ROLE_DETAIL></ROLE></ROLES>`
    + (b.ssnLast4 ? `<TAXPAYER_IDENTIFIERS><TAXPAYER_IDENTIFIER><TaxpayerIdentifierType>SocialSecurityNumber</TaxpayerIdentifierType><TaxpayerIdentifierValue>XXXXX${esc(b.ssnLast4)}</TaxpayerIdentifierValue></TAXPAYER_IDENTIFIER></TAXPAYER_IDENTIFIERS>` : "") + `</PARTY>`).join("");
  const lo = l.loanOfficer.split(" ");
  const loX = `<PARTY><INDIVIDUAL><NAME>${el("FirstName", lo[0])}${el("LastName", lo.slice(1).join(" "))}</NAME></INDIVIDUAL><ROLES><ROLE><ROLE_DETAIL><PartyRoleType>LoanOriginator</PartyRoleType></ROLE_DETAIL></ROLE></ROLES></PARTY>`
    + (u.originator.orgName ? `<PARTY><LEGAL_ENTITY><LEGAL_ENTITY_DETAIL>${el("FullName", u.originator.orgName)}</LEGAL_ENTITY_DETAIL></LEGAL_ENTITY><ROLES><ROLE><ROLE_DETAIL><PartyRoleType>LoanOriginationCompany</PartyRoleType></ROLE_DETAIL></ROLE></ROLES></PARTY>` : "");
  const assetsX = u.assets.map((a) => `<ASSET><ASSET_DETAIL>${el("AssetAccountIdentifier", a.account)}${el("AssetCashOrMarketValueAmount", amt(a.value))}<AssetType>${aRev[a.type] ?? "Other"}</AssetType></ASSET_DETAIL><ASSET_HOLDER><NAME>${el("FullName", a.institution)}</NAME></ASSET_HOLDER></ASSET>`)
    .concat(u.otherAssets.filter((o) => o.type === "Earnest Money").map((o) => `<ASSET><ASSET_DETAIL>${el("AssetCashOrMarketValueAmount", amt(o.value))}<AssetType>EarnestMoney</AssetType></ASSET_DETAIL></ASSET>`))
    .concat(u.gifts.map((g) => `<ASSET><ASSET_DETAIL>${el("AssetCashOrMarketValueAmount", amt(g.value))}<AssetType>${g.type === "Grant" ? "Grant" : g.type === "Gift of Equity" ? "GiftOfPropertyEquity" : "GiftOfCash"}</AssetType></ASSET_DETAIL></ASSET>`)).join("");
  const liabX = u.liabilities.map((x) => `<LIABILITY><LIABILITY_DETAIL>${el("LiabilityAccountIdentifier", x.account)}${el("LiabilityMonthlyPaymentAmount", amt(x.payment))}<LiabilityPayoffStatusIndicator>${x.payoff}</LiabilityPayoffStatusIndicator><LiabilityType>${lRev[x.type] ?? "Other"}</LiabilityType>${el("LiabilityUnpaidBalanceAmount", amt(x.balance))}</LIABILITY_DETAIL><LIABILITY_HOLDER><NAME>${el("FullName", x.creditor)}</NAME></LIABILITY_HOLDER></LIABILITY>`).join("");
  const he = ([["HomeownersInsurance", u.l3.hoi], ["RealEstateTax", u.l3.taxes], ["HomeownersAssociationDuesAndCondominiumFees", u.l3.dues], ["SupplementalPropertyInsurance", u.l3.supplementalIns]] as const)
    .filter(([, v]) => n2(v) > 0).map(([t, v]) => `<HOUSING_EXPENSE><HousingExpensePaymentAmount>${n2(v).toFixed(2)}</HousingExpensePaymentAmount><HousingExpenseTimingType>Proposed</HousingExpenseTimingType><HousingExpenseType>${t}</HousingExpenseType></HOUSING_EXPENSE>`).join("");
  const term = (prod?.term ?? 30) * 12, refi = l.purpose !== "Purchase";
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- TPO Layer sandbox export. Synthetic data. SSNs are masked: TPO Layer keeps only the last 4 digits. -->
<MESSAGE xmlns="http://www.mismo.org/residential/2009/schemas" MISMOReferenceModelIdentifier="3.4.032420160128">
<ABOUT_VERSIONS><ABOUT_VERSION><CreatedDatetime>${new Date(0).toISOString()}</CreatedDatetime><DataVersionName>TPO Layer export</DataVersionName></ABOUT_VERSION></ABOUT_VERSIONS>
<DEAL_SETS><DEAL_SET><DEALS><DEAL>
<ASSETS>${assetsX}</ASSETS>
<COLLATERALS><COLLATERAL><SUBJECT_PROPERTY>${addrX(p)}<PROPERTY_DETAIL>${el("FinancedUnitCount", p.units)}<PropertyEstimatedValueAmount>${amt(p.value)}</PropertyEstimatedValueAmount><PropertyMixedUsageIndicator>${p.mixedUse === "Yes"}</PropertyMixedUsageIndicator><PropertyUsageType>${occ}</PropertyUsageType>${u.l1.projectType.startsWith("Condominium") ? "<ProjectLegalStructureType>Condominium</ProjectLegalStructureType>" : ""}${u.l1.projectType.startsWith("Planned") ? "<PUDIndicator>true</PUDIndicator>" : ""}${p.manufactured === "Yes" ? "<ConstructionMethodType>Manufactured</ConstructionMethodType>" : ""}</PROPERTY_DETAIL>${p.salesPrice ? `<SALES_CONTRACTS><SALES_CONTRACT><SALES_CONTRACT_DETAIL><SalesContractAmount>${amt(p.salesPrice)}</SalesContractAmount></SALES_CONTRACT_DETAIL></SALES_CONTRACT></SALES_CONTRACTS>` : ""}</SUBJECT_PROPERTY></COLLATERAL></COLLATERALS>
<LIABILITIES>${liabX}</LIABILITIES>
<LOANS><LOAN LoanRoleType="SubjectLoan"><AMORTIZATION><AMORTIZATION_RULE><AmortizationType>Fixed</AmortizationType><LoanAmortizationPeriodCount>${term}</LoanAmortizationPeriodCount><LoanAmortizationPeriodType>Month</LoanAmortizationPeriodType></AMORTIZATION_RULE></AMORTIZATION>${he ? `<HOUSING_EXPENSES>${he}</HOUSING_EXPENSES>` : ""}<LOAN_IDENTIFIERS><LOAN_IDENTIFIER><LoanIdentifier>${esc(l.id)}</LoanIdentifier><LoanIdentifierType>LenderLoan</LoanIdentifierType></LOAN_IDENTIFIER></LOAN_IDENTIFIERS><MATURITY><MATURITY_RULE><LoanMaturityPeriodCount>${term}</LoanMaturityPeriodCount><LoanMaturityPeriodType>Month</LoanMaturityPeriodType></MATURITY_RULE></MATURITY>${refi ? `<REFINANCE><RefinanceCashOutDeterminationType>${u.l1.refiType === "Cash Out" ? "CashOut" : u.l1.refiType === "No Cash Out" ? "NoCashOut" : "LimitedCashOut"}</RefinanceCashOutDeterminationType></REFINANCE>` : ""}<TERMS_OF_LOAN><BaseLoanAmount>${l.amount.toFixed(2)}</BaseLoanAmount><LoanPurposeType>${refi ? "Refinance" : "Purchase"}</LoanPurposeType><MortgageType>${mt}</MortgageType><NoteRatePercent>${l.rate.toFixed(3)}</NoteRatePercent></TERMS_OF_LOAN></LOAN></LOANS>
<PARTIES>${borrowersX}${loX}</PARTIES>
</DEAL></DEALS></DEAL_SET></DEAL_SETS>
</MESSAGE>
`;
}

/** Channel can't come from a MISMO file: it's how the partner does business with the lender. */
export const defaultChannel = (): Channel => "Wholesale";
