/**
 * The loan data contract. Every screen reads loans in this shape and nothing else.
 *
 * Today the data comes from mockEncompass (synthetic loans). In Stage 3 an Encompass adapter
 * maps ICE API fields into this same shape, so screens and rules don't change.
 *
 * Encompass field IDs in comments were checked against ICE's documentation on 2026-12-17 (docs/encompass-verification.md).
 * Anything marked UNVERIFIED has not been confirmed yet.
 */
import type { ISODate } from "../domain/calendar";

export type Channel = "Wholesale" | "Non-Delegated";
export type Purpose = "Purchase" | "Refinance";
export type CondGroup = "PTD" | "PTF" | "PTP"; // prior to docs / funding / purchase
/** Uploaded = document attached by the partner, not yet sent to underwriting. */
export type CondStatus = "Outstanding" | "Uploaded" | "Submitted" | "Under review" | "Cleared" | "Rejected";
export type SideType = "Notice of Incomplete" | "Withdrawn" | "Denied" | "Cancelled";
export type Disclosure =
  | "Not disclosed" | "LE sent, awaiting signature" | "LE signed" | "Re-disclosure needed"
  | "Revised LE sent" | "CD sent, awaiting signature" | "CD signed";

export interface Condition {
  id: string;
  group: CondGroup;
  text: string;
  status: CondStatus;
  updated: ISODate;
  docs: string[];
  reason?: string; // why the underwriter rejected it
  messages: Message[];
}

export interface Message { from: string; text: string; at: string; role?: string } // at = ISO timestamp; role = chat role (Broker, Underwriter, …), older messages have none

export interface SideStatus {
  type: SideType;
  date: ISODate;
  reason: string;
  due?: ISODate; // Notice of Incomplete response deadline
}

/** Items the lender requires before it will prepare the Initial Closing Disclosure. */
export interface IcdRequirements {
  titleCompany: string;
  titleStatus: "approved" | "pending" | "none";
  invoices: { appraisal: boolean; credit: boolean; title: boolean };
  taxes: boolean;
  hoi: boolean;
  suspended: string; // non-empty = underwriting suspended, with the reason
}

export interface Loan {
  id: string;            // loan number (364, confirmed)
  borrower: string;      // display name (first/last name 4000/4002, confirmed)
  channel: Channel;      // (Loan Channel 2626, confirmed)
  purpose: Purpose;      // (Loan Purpose 19, confirmed)
  program: string;
  amount: number;        // base loan amount (1109, confirmed); TPO Layer owns it
  /** Total loan amount as Encompass calculated it (field 2, read-only here), and the base amount it was calculated for. */
  totalLoan?: { amount: number; base: number };
  rate: number;          // note rate % (3, confirmed)
  loanOfficer: string;
  stage: number;         // index into STAGES (lender milestones mapped to TPO stages)
  stageEntered: ISODate[]; // date the loan entered each stage up to the current one
  closing?: ISODate;     // scheduled closing → Encompass Estimated Closing Date (763, confirmed; Zach 2026-12-17). Actual Closing Date 748 is not synced.
  lockExpires?: ISODate; // (Lock Expires 762, confirmed)
  appraisalDue?: ISODate;
  appraisalReceived?: ISODate;
  cdSent?: ISODate;
  icdOrdered?: { day: ISODate; mins: number }; // minutes past midnight CT
  disclosure: Disclosure;
  conditions: Condition[];
  side?: SideStatus;
  req: IcdRequirements;
  lockRequest?: { kind: "lock" | "extension"; at: string }; // older lock-desk request (replaced by pricing locks)
  productId: string;     // pricing product, e.g. "C30"
  fico: number;          // representative credit score: lowest middle score on the current credit report
  pricing: PricingInputs; // pricing inputs that aren't on the 1003
  lock?: LoanLock;       // set when the rate is locked
  fees: LoanFee[];       // closing costs (Fees section); used by Compliance
  docs: LoanDoc[];       // loan file documents (the file manager / eFolder)
  credit: CreditReport[]; // credit reports, oldest first; the last is current
  aus: AusRun[];         // automated underwriting runs (DU and LPA), oldest first
  ausChoice?: "DU" | "LPA"; // findings the broker submits with
  income?: IncomeRecord; // latest income calculator run
  packages: DocPackage[]; // DocMagic document packages, oldest first
  feeQuotes?: FeeQuote[]; // SmartFees quotes, oldest first
  activity: { at: string; text: string }[];                // partner actions, newest last
  chat?: Message[];                                        // loan chat, oldest first (condition messages live on each condition)
  urla: Urla;                                              // the 1003, as entered
}

/* ---------- Uniform Residential Loan Application (Fannie Mae Form 1003 / Freddie Mac Form 65, Effective 1/2021) ----------
   Every field on the Borrower Information and Lender Loan Information components, the Additional Borrower
   (extra entries in `borrowers`), the Unmarried Addendum and the Continuation Sheet.
   Values are strings exactly as typed (money included); booleans are checkboxes. lib/domain/urla*.ts parses them.
   "dna" = the form's "Does not apply" box for that block. */
export type YesNo = "Yes" | "No" | "";
export interface UrlaAddress { street: string; unit: string; city: string; state: string; zip: string; country: string }
export type UrlaHousingAddress = UrlaAddress & { years: string; months: string; housing: string; rent: string };

/** 1b (first entry) and 1c (each additional entry). */
export interface UrlaJob extends UrlaAddress {
  employer: string; phone: string; position: string;
  startDate: string;          // MM/DD/YYYY
  lineYears: string; lineMonths: string;
  partyToTransaction: boolean; // employed by family member, seller, real estate agent or other party
  selfEmployed: boolean; ownership: "" | "Less than 25%" | "25% or more"; incomeLoss: string;
  base: string; overtime: string; bonus: string; commission: string; military: string; other: string; // gross $/month
}
/** 1d */
export interface UrlaPrevJob extends UrlaAddress {
  employer: string; position: string; startDate: string; endDate: string; selfEmployed: boolean; income: string;
}
export interface UrlaBorrower {
  // 1a
  first: string; middle: string; last: string; suffix: string;
  ssnLast4: string;           // sandbox keeps only the last 4 of the SSN/ITIN
  alternateNames: string; dob: string; citizenship: string;
  creditType: "" | "Individual" | "Joint"; jointInitials: string;
  marital: string; dependentsCount: string; dependentsAges: string;
  homePhone: string; cellPhone: string; workPhone: string; workExt: string; email: string;
  current: UrlaHousingAddress;
  formerDna: boolean; former: UrlaHousingAddress;
  mailingDna: boolean; mailing: UrlaAddress;
  // Unmarried Addendum
  unmarried: { relationship: YesNo; type: string; explain: string; state: string };
  // 1b-1e
  jobsDna: boolean; jobs: UrlaJob[];
  prevJobsDna: boolean; prevJobs: UrlaPrevJob[];
  otherIncomeDna: boolean; otherIncome: { source: string; amount: string }[];
  // 5
  decl: Record<string, string>; // A, A1, A1type, A1title, B, C, Camount, D1, D2, E, F ... M
  bankruptcy: { ch7: boolean; ch11: boolean; ch12: boolean; ch13: boolean };
  // 6
  ack: { signed: boolean; date: string };
  // 7
  military: { served: YesNo; active: boolean; activeExpires: string; retired: boolean; reserve: boolean; survivingSpouse: boolean };
  // 8
  demo: {
    hispanic: boolean; mexican: boolean; puertoRican: boolean; cuban: boolean; otherHispanic: boolean; otherHispanicText: string;
    notHispanic: boolean; ethnicityDecline: boolean;
    amIndian: boolean; amIndianTribe: string;
    asian: boolean; asianIndian: boolean; chinese: boolean; filipino: boolean; japanese: boolean; korean: boolean; vietnamese: boolean; otherAsian: boolean; otherAsianText: string;
    black: boolean;
    pacific: boolean; nativeHawaiian: boolean; guamanian: boolean; samoan: boolean; otherPacific: boolean; otherPacificText: string;
    white: boolean; raceDecline: boolean;
    sex: string;
    method: string; visualEthnicity: YesNo; visualSex: YesNo; visualRace: YesNo;
  };
}
export interface UrlaAsset { owner: string; type: string; institution: string; account: string; value: string }            // 2a
export interface UrlaOtherAsset { owner: string; type: string; value: string }                                              // 2b
export interface UrlaLiability { owner: string; type: string; creditor: string; account: string; balance: string; payoff: boolean; payment: string } // 2c
export interface UrlaOtherLiability { owner: string; type: string; payment: string }                                         // 2d
export interface UrlaReoMortgage { creditor: string; account: string; payment: string; balance: string; payoff: boolean; type: string; creditLimit: string }
export interface UrlaReo extends UrlaAddress {                                                                              // 3a-3c
  owner: string; value: string; status: string; occupancy: string; expenses: string; rent: string; mortgages: UrlaReoMortgage[];
}
export interface UrlaNewMortgage { creditor: string; lien: string; payment: string; amount: string; creditLimit: string }    // 4b
export interface UrlaGift { type: string; deposited: string; source: string; value: string }                                // 4d

export interface Urla {
  lenderLoanNo: string; agencyCaseNo: string;
  borrowers: UrlaBorrower[];
  assetsDna: boolean; assets: UrlaAsset[];
  otherAssetsDna: boolean; otherAssets: UrlaOtherAsset[];
  liabilitiesDna: boolean; liabilities: UrlaLiability[];
  otherLiabilitiesDna: boolean; otherLiabilities: UrlaOtherLiability[];
  reoDna: boolean; reo: UrlaReo[];                     // reoDna = "I do not own any real estate"
  property: { street: string; unit: string; city: string; state: string; zip: string; county: string; units: string;
    value: string; salesPrice: string; occupancy: string; mixedUse: YesNo; manufactured: YesNo; purposeOther: string };
  newMortgagesDna: boolean; newMortgages: UrlaNewMortgage[];
  rentalDna: boolean; expectedRent: string;
  giftsDna: boolean; gifts: UrlaGift[];
  originator: { orgName: string; orgAddress: string; orgNmls: string; orgLicense: string; name: string; nmls: string; license: string; email: string; phone: string; signed: boolean; date: string };
  l1: { communityBorrower: boolean; communityProperty: boolean; contractForDeed: boolean; renovation: boolean; construction: boolean;
    constructionClosing: string; constructionCosts: string; lotAcquired: string; lotCost: string;
    refiType: string; refiProgram: string; refiProgramOther: string; energyImprovement: boolean; energyLien: boolean; projectType: string };
  l2: { titleNames: string; titleCurrentNames: string; estate: string; leaseholdExpires: string; manner: string; mannerOther: string;
    trustInterVivos: boolean; trustLand: boolean; indianLand: string };
  l3: { lien: string; amortization: string; armInitial: string; armSubsequent: string; amortOther: string;
    balloon: boolean; balloonTerm: string; interestOnly: boolean; ioTerm: string; negAm: boolean; prepay: boolean; prepayTerm: string;
    buydown: boolean; buydownRate: string; featureOther: boolean; featureOtherText: string;
    hoi: string; supplementalIns: string; taxes: string; dues: string; otherPayment: string };
  l4: { improvements: string; land: string; payoffMortgages: string; closingCosts: string; discountPoints: string; sellerCredits: string };
  continuation: string;
}

export type FeeSection = "A" | "B" | "C" | "E" | "F" | "G" | "H";
export type FeeTol = "0%" | "10%" | "No limit";
export type FeePayer = "Borrower" | "Seller" | "Lender" | "Other";
export interface LoanFee {
  id: string; sec: FeeSection; name: string;
  amount: number;        // current amount
  le: number | null;     // amount on the Loan Estimate; null = added after the LE went out
  paidBy: FeePayer;
  provider: string; affiliate: boolean; // affiliate of the lender or broker: third-party fees then count in points and fees
  cat: string;           // provider category (picks the provider list)
  tol: FeeTol;           // base tolerance for the fee's section
  custom?: boolean;      // typed in, not from the catalog
}
export interface PricingInputs {
  lockDays: number; comp: "LPC" | "BPC"; ami100: boolean; escrowWaived: boolean;
  areaLimit: string; fhaAreaLimit: string; vaEligible: boolean; usdaEligible: boolean;
}
export interface PriceAdj { n: string; v: number; src: string }
export interface LoanLock {
  productId: string; rate: number; days: number;
  on: ISODate; sheetId: string;
  base: number; adj: PriceAdj[]; comp: number; final: number;   // price snapshot at lock (final includes extensions)
  extensions: { days: number; cost: number; on: ISODate }[];
  relocked: boolean;
}

/** The single doorway to loan data. Swap the implementation, keep the screens. */
export interface LosClient {
  listLoans(): Promise<Loan[]>;
  getLoan(id: string): Promise<Loan | null>;
}

/** Correspondent / broker setup, set by the lender when onboarding the partner. */
export interface Partner {
  name: string;
  nmls: string;
  perms: Record<Channel, ChannelPerms>; // what the partner may do itself, by channel (set by the lender at partner setup)
}
export type FeeQuoteAccess = "None" | "Order" | "Order and apply";
export interface ChannelPerms {
  draws: Record<DocPackageKind, boolean>; // DocMagic packages the partner draws itself (otherwise it requests them from the lender)
  feeQuotes: FeeQuoteAccess;              // SmartFees quotes
}

/** Lender settings that change pipeline rules. */
export interface LenderSettings {
  icdTurnDays: number;     // disclosure desk turn time, desk business days
  icdCutoffMins: number;   // order cutoff, minutes past midnight CT
  agingLateMultiple: number; // "over target" = days in stage > target × this
  lockAlertDays: number;
  closeAlertDays: number;
  approvedTitleCompanies: string[];
}

/* ---------- loan file documents (Encompass eFolder style) ---------- */
export type DocFolder =
  | "Application" | "Disclosures" | "Credit" | "Underwriting" | "Income and employment" | "Assets" | "Appraisal and property"
  | "Title and closing" | "Insurance" | "Invoices" | "Conditions: other" | "Other";
/** One saved copy of a document. `key` finds the file bytes in the document store; "sample:..." = generated sample PDF. */
export interface DocVersion { v: number; fileName: string; size: number; mime: string; key: string; at: string; by: DocAuthor }
export interface LoanDoc {
  id: string;
  name: string;
  folder: DocFolder;
  versions: DocVersion[]; // oldest first; the last one is current
  condId?: string;        // condition it was uploaded for
  source: "Lender" | "Condition" | "ICD item" | "Direct upload";
  description?: string;
  review?: DocReview;     // underwriter's decision on one version
  comments?: DocComment[];
}
/** Who did something in the loan file. Older saved uploads say "You" (= the broker). */
export type DocAuthor = "Broker" | "Underwriter" | "Lender" | "You";
export interface DocReview { status: "Cleared" | "Rejected"; reason?: string; v: number; at: string; by: DocAuthor }
export interface DocComment { at: string; by: DocAuthor; text: string }

/* ---------- credit (synthetic: no real bureau or credit vendor is ever called) ---------- */
export type Bureau = "Equifax" | "Experian" | "TransUnion";
export interface CreditBorrower { name: string; scores: Record<Bureau, number | null> } // null = no score from that bureau
export interface CreditReport {
  id: string;             // credit reference number
  vendor: string;         // credit reporting agency
  kind: "Original" | "Reissue" | "New pull";
  pulled: string;         // date the bureaus were pulled (a reissue keeps the original pull date)
  at: string;             // when it was added to the loan
  by: DocAuthor;
  borrowers: CreditBorrower[];
  inquiries90: number;    // inquiries in the last 90 days
  utilization: number;    // revolving utilization, %
  lates12: number;        // mortgage lates in the last 12 months
  publicRecords: number;
  tradelines: number;
}

/* ---------- automated underwriting (synthetic engines, not Fannie Mae DU or Freddie Mac LPA) ---------- */
export type AusEngine = "DU" | "LPA";
export interface AusFinding { cat: "Approval conditions" | "Income" | "Assets and reserves" | "Credit" | "Property" | "Red flags"; text: string }
export interface AusRun {
  id: string; engine: AusEngine; caseId: string; n: number; at: string; by: DocAuthor;
  rec: string;            // e.g. "Approve/Eligible", "Accept/Eligible", "Refer with Caution", "Caution", "Out of Scope"
  status: "good" | "mid" | "bad";
  eligible: boolean;
  inputs: { amount: number; rate: number; ltv: number; cltv: number; dti: number; fico: number; reserves: number; creditId: string; program: string };
  reservesRequired: number; // months
  valueWaiver: boolean;   // DU value acceptance / LPA ACE offered
  findings: AusFinding[];
}

/* ---------- income calculator ---------- */
export type IncomeLoanType = "FNMA" | "FHLMC" | "FHA" | "VA" | "USDA";
export interface IncomeRecord {
  at: string; by: DocAuthor;
  loanType: IncomeLoanType;
  state: IncomeCalcState;          // the calculator's inputs, read from the redacted documents
  sources: string[];               // document ids that were run
  redactedDocId?: string;          // the redacted PDF in Documents
  redaction: { pages: number; counts: Record<string, number>; names: number; ocrUsed: number; ocrFailed: boolean };
  log: string[]; warnings: string[]; unread: { name: string; why: string }[];
}
/** Same shape as the Income Calculator artifact's state (see lib/income/engine.js). */
export interface IncomeCalcState {
  loanType: IncomeLoanType; fileName: string; preparedBy: string; date: string; notes: string; settings: { declinePct: string };
  jobs: IncomeJob[]; nti: Record<string, string>[]; ss: Record<string, string>[];
}
export interface IncomeSec { ytd?: string; py1?: string; py2?: string; stabilized?: boolean; justified?: boolean; label?: string }
export interface IncomeJob {
  borrower: string; employer: string; ytdFrom: string; ytdThrough: string; hireDate?: string;
  base: IncomeSec & { type: string; rate: string; freq: string; hours: string };
  ot: IncomeSec; bonus: IncomeSec; comm: IncomeSec; other: IncomeSec;
}

/* ---------- document packages (DocMagic layer; sandbox uses a stand-in, never the real DocMagic) ---------- */
export type DocPackageKind = "Initial disclosures" | "Redisclosure" | "Initial CD" | "Closing package";
export type SignMethod = "eSign" | "Wet sign" | "Review only";
export interface PkgDoc { reqId: string; name: string; form?: string; sign: SignMethod; added?: boolean }
export interface PkgSigner { name: string; role: "Borrower" | "Loan originator" | "Settlement agent"; status: "Waiting" | "Sent" | "Viewed" | "Signed"; at?: string }
export interface PkgAudit { lv: "pass" | "warn" | "stop"; text: string }
export type CocReason = "Changed circumstance affecting settlement charges" | "Changed circumstance affecting eligibility" | "Revisions requested by the consumer" | "Interest rate locked" | "Loan Estimate expired (10 business days)" | "Delayed settlement on construction loan";
export interface DocPackage {
  id: string;             // DocMagic package number (sandbox: made up)
  kind: DocPackageKind;
  status: "Requested" | "Drawn" | "Sent" | "Signed" | "Cancelled";
  requestedAt?: string; requestedBy?: DocAuthor;
  drawnAt?: string; drawnBy?: DocAuthor;
  sentAt?: string; expires?: ISODate; completedAt?: string;
  cancelled?: { at: string; reason: string };
  coc?: { reason: CocReason; date: ISODate; note: string };
  docs: PkgDoc[]; signers: PkgSigner[]; audit: PkgAudit[];
}

/* ---------- fee quotes (SmartFees layer; sandbox uses a stand-in, never the real SmartFees) ---------- */
export interface FeeQuoteLine { name: string; sec: FeeSection; amount: number; paidBy: FeePayer; provider: string; cat: string; tol: FeeTol; basis: string }
export interface FeeQuote {
  id: string;                 // SmartFees quote number (sandbox: made up)
  kind: "Pre-qual" | "Full";  // pre-qual: itemized estimate, no providers; full: providers picked, guaranteed
  at: string; by: DocAuthor;
  inputs: { state: string; county: string; zip: string; purpose: string; amount: number; price: number; value: number; owners: boolean };
  titleProvider?: string;
  guaranteed: boolean;
  lines: FeeQuoteLine[];
  applied?: { at: string; names: string[]; by?: DocAuthor; override?: { reason: string; changes: { name: string; from: number | null; to: number }[] } };
}
