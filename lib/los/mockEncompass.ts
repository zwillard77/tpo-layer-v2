/**
 * mockEncompass: synthetic loans only. No real borrower data, ever.
 * Names are invented; loan numbers start with SBX-.
 *
 * Dates are built relative to "today" so the pipeline always looks live, and each loan is
 * hand-specified to exercise one rule (ICD due today, lock expired, rejected condition, ...).
 */
import type { SideType, Condition, CondStatus, Loan, LosClient, LenderSettings, Partner, IcdRequirements } from "./types";
import { addDays, deskBiz, prevOk, stepBack, stepFwd, toDate, tridBiz, ymd } from "../domain/calendar";
import { S, STAGES } from "../domain/stages";
import { mockUrla } from "./mockUrla";
import { estimatedTotal } from "../domain/totalLoan";
import { sampleFees } from "../domain/fees";
import { mockDocs } from "./mockDocs";
import { mockPackages } from "./mockPackages";
import { VENDORS, sampleReport } from "../domain/credit";
import { bestEngine, runEngine } from "../domain/aus";
import { defaultConfig, sheetIdFor } from "../pricing/config";
import { quote } from "../pricing/engine";
import { productByName } from "../pricing/products";
import { scenarioFromLoan } from "../pricing/scenario";

export const MOCK_SETTINGS: LenderSettings = {
  icdTurnDays: 1,
  icdCutoffMins: 16 * 60,
  agingLateMultiple: 1.5,
  lockAlertDays: 5,
  closeAlertDays: 10,
  approvedTitleCompanies: ["Lakeview Title Co.", "Prairie Abstract & Title", "Keystone Escrow & Title"],
};
export const MOCK_PARTNER: Partner = { name: "Lakeshore Home Loans", nmls: "0000000", perms: {
  Wholesale: { draws: { "Initial disclosures": true, Redisclosure: false, "Initial CD": false, "Closing package": false }, feeQuotes: "Order and apply" },
  "Non-Delegated": { draws: { "Initial disclosures": true, Redisclosure: true, "Initial CD": false, "Closing package": false }, feeQuotes: "Order and apply" },
} };

const PTD = [
  "Verification of employment dated within 10 days of closing",
  "Most recent month's bank statement, all pages",
  "Letter of explanation for recent credit inquiries",
  "Homeowners insurance declarations page with mortgagee clause",
  "Signed IRS Form 4506-C",
  "Gift letter and proof of donor funds transfer",
  "Two most recent pay stubs",
];
const PTF = ["Final signed Closing Disclosure", "Settlement agent wire instructions, verified by phone", "Final title commitment with updated vesting"];
const PTP = ["Collateral file shipped: original note endorsed to lender", "Recorded deed of trust or certified copy", "Final title policy"];

/** Closing date whose ICD order-by date lands `deskDaysOut` desk days from today (0 = today). */
function closingForOrderBy(today: Date, deskDaysOut: number, turnDays: number): Date {
  const target = deskDaysOut === 0 ? today : deskDaysOut > 0 ? stepFwd(today, deskDaysOut, deskBiz) : stepBack(today, -deskDaysOut, deskBiz);
  for (let n = -10; n < 90; n++) {
    const cl = addDays(today, n);
    if (!deskBiz(cl)) continue;
    const orderBy = stepBack(prevOk(stepBack(cl, 3, tridBiz), deskBiz), turnDays, deskBiz);
    if (ymd(orderBy) >= ymd(target)) return cl;
  }
  return addDays(today, 30);
}

interface Spec {
  borrower: string;
  channel?: Loan["channel"];
  purpose?: Loan["purpose"];
  program?: string;
  amount: number;
  rate: number;
  lo?: string;
  stage: number;
  daysIn: number;
  closeIn?: number;          // days from today
  icdOrderIn?: number;       // alternative: closing set so ICD order-by is N desk days out
  lockVsClose?: number;      // lock expiry, days after closing (negative = before)
  lockIn?: number;           // lock expiry, days from today (overrides lockVsClose)
  floating?: boolean;
  ptd?: CondStatus[];
  late?: CondStatus[];       // PTF (wholesale) or PTP (non-delegated) statuses
  side?: { type: SideType; ago: number; reason: string };
  disclosure?: Loan["disclosure"];
  cdSentAgo?: number;
  icdOrderedYesterday?: boolean;
  req?: Partial<IcdRequirements>;
}

const SPECS: Spec[] = [
  // Needs action today
  { borrower: "Marcus & Elena Reyes", amount: 412000, rate: 6.625, stage: S.CTC, daysIn: 1, icdOrderIn: 0, ptd: ["Cleared", "Cleared", "Cleared", "Cleared"], late: ["Outstanding", "Submitted"] },
  { borrower: "Priya Raman", amount: 356000, rate: 6.25, program: "FHA 30-yr fixed", stage: S.AWC, daysIn: 4, icdOrderIn: 1, ptd: ["Outstanding", "Rejected", "Cleared", "Submitted", "Cleared"], late: ["Outstanding"], req: { hoi: false, invoices: { appraisal: true, credit: true, title: false } } },
  { borrower: "Tom Kowalski", purpose: "Refinance", amount: 298000, rate: 6.375, stage: S.AWC, daysIn: 11, icdOrderIn: -1, ptd: ["Outstanding", "Outstanding", "Cleared", "Cleared"], late: ["Outstanding"], req: { taxes: false } },
  { borrower: "Danielle & Chris Okafor", amount: 538000, rate: 6.5, program: "Jumbo 30-yr fixed", stage: S.CSU, daysIn: 1, closeIn: 16, lockIn: 3, ptd: ["Submitted", "Rejected", "Cleared", "Under review"], late: ["Outstanding", "Outstanding"] },
  { borrower: "Hannah Lindqvist", amount: 265000, rate: 6.875, stage: 3, daysIn: 4, closeIn: 34, lockVsClose: 8 },
  { borrower: "Jamal Whitaker", amount: 444000, rate: 6.5, lo: "Alicia Moreno", stage: S.CTC, daysIn: 2, icdOrderIn: 0, icdOrderedYesterday: true, ptd: ["Cleared", "Cleared", "Cleared"], late: ["Cleared", "Outstanding"] },
  { borrower: "Grace Nakamura", channel: "Non-Delegated", amount: 389000, rate: 6.25, stage: S.FUNDED, daysIn: 6, closeIn: -8, ptd: ["Cleared", "Cleared", "Cleared"], late: ["Outstanding", "Submitted", "Cleared"], disclosure: "CD signed", cdSentAgo: 12 },
  { borrower: "Luis Ortega", amount: 318000, rate: 6.75, stage: 0, daysIn: 4, closeIn: 40, floating: true },
  // Lock problems
  { borrower: "Brianna & Kyle Foster", amount: 475000, rate: 6.625, stage: S.UW, daysIn: 2, closeIn: 21, lockIn: -2 },
  { borrower: "Samuel Adeyemi", program: "VA 30-yr fixed", amount: 402000, rate: 6.125, stage: S.SETUP, daysIn: 1, closeIn: 26, lockVsClose: -3 },
  // Moving along: lender, borrower or title has it
  { borrower: "Megan O'Rourke", amount: 233000, rate: 6.5, stage: 1, daysIn: 1, closeIn: 38, floating: true },
  { borrower: "Ethan Brooks", amount: 291000, rate: 6.375, stage: 2, daysIn: 2, closeIn: 33, lockVsClose: 12, disclosure: "LE sent, awaiting signature" },
  { borrower: "Aisha Khan", program: "Conventional 15-yr fixed", purpose: "Refinance", amount: 210000, rate: 5.875, stage: S.UW, daysIn: 5, closeIn: 19, lockVsClose: 10 },
  { borrower: "Robert & Linda Hale", amount: 615000, rate: 6.75, program: "Jumbo 30-yr fixed", stage: S.CSU, daysIn: 1, closeIn: 13, lockVsClose: 9, ptd: ["Submitted", "Submitted", "Under review", "Cleared"], late: ["Outstanding", "Outstanding"] },
  { borrower: "Carmen Delgado", amount: 344000, rate: 6.5, stage: S.DOCS, daysIn: 1, closeIn: 1, lockVsClose: 6, ptd: ["Cleared", "Cleared", "Cleared"], late: ["Cleared", "Cleared"], disclosure: "CD signed", cdSentAgo: 5 },
  { borrower: "Noah Petersen", channel: "Non-Delegated", amount: 287000, rate: 6.625, stage: S.CTC, daysIn: 1, icdOrderIn: 4, ptd: ["Cleared", "Cleared", "Cleared", "Cleared"], late: ["Outstanding", "Outstanding"] },
  { borrower: "Olivia Tran", channel: "Non-Delegated", amount: 362000, rate: 6.5, stage: S.SETUP, daysIn: 3, closeIn: 24, lockVsClose: 7 },
  { borrower: "Kevin Ng", channel: "Non-Delegated", purpose: "Refinance", amount: 255000, rate: 6.25, stage: S.AWC, daysIn: 2, icdOrderIn: 6, ptd: ["Outstanding", "Cleared", "Cleared", "Submitted"], late: ["Outstanding"] },
  { borrower: "Fatima Haddad", amount: 299000, rate: 6.875, stage: 2, daysIn: 6, closeIn: 30, lockVsClose: 5, disclosure: "LE sent, awaiting signature" },
  // Done
  { borrower: "Wes Callahan", amount: 380000, rate: 6.5, stage: S.FUNDED, daysIn: 3, closeIn: -3, ptd: ["Cleared", "Cleared", "Cleared"], late: ["Cleared", "Cleared"], disclosure: "CD signed", cdSentAgo: 8 },
  { borrower: "Isabel Moreno", channel: "Non-Delegated", amount: 322000, rate: 6.375, stage: S.PURCHASED, daysIn: 2, closeIn: -15, ptd: ["Cleared", "Cleared", "Cleared"], late: ["Cleared", "Cleared"], disclosure: "CD signed", cdSentAgo: 19 },
  // Side statuses
  { borrower: "Rachel Stein", amount: 349000, rate: 6.625, stage: S.UW, daysIn: 4, closeIn: 20, lockVsClose: 8, side: { type: "Notice of Incomplete", ago: 3, reason: "Missing 2024 and 2025 tax returns with all schedules, and a signed explanation of a 4-month employment gap." } },
  { borrower: "Andre & Tasha Coleman", amount: 455000, rate: 6.5, stage: 2, daysIn: 3, closeIn: 28, lockVsClose: 6, side: { type: "Withdrawn", ago: 2, reason: "Borrower withdrew the application." } },
  { borrower: "Victor Alvarez", amount: 395000, rate: 7.0, stage: S.UW, daysIn: 3, closeIn: 18, lockVsClose: 6, side: { type: "Denied", ago: 1, reason: "Debt-to-income ratio exceeds the program maximum." } },
];

const LOS_NAMES = ["Jordan Pike", "Alicia Moreno", "Sam Whitfield"];

function build(spec: Spec, i: number, today: Date): Loan {
  const channel = spec.channel ?? "Wholesale";
  const id = `SBX-${String(260101 + i * 37).padStart(6, "0")}`;
  const entered: Date[] = [];
  let at = addDays(today, -spec.daysIn);
  entered[spec.stage] = at;
  for (let j = spec.stage - 1; j >= 0; j--) { at = prevOk(addDays(at, -Math.max(1, STAGES[j].sla)), deskBiz); entered[j] = at; }

  const closing = spec.icdOrderIn !== undefined ? closingForOrderBy(today, spec.icdOrderIn, MOCK_SETTINGS.icdTurnDays)
    : spec.closeIn !== undefined ? addDays(today, spec.closeIn) : undefined;
  let lock: Date | undefined;
  if (!spec.floating && spec.stage >= 2 && spec.stage < S.FUNDED) {
    lock = spec.lockIn !== undefined ? addDays(today, spec.lockIn) : closing ? addDays(closing, spec.lockVsClose ?? 10) : undefined;
  }

  let cid = 0;
  const conds: Condition[] = [];
  const mkCond = (group: Condition["group"], text: string, status: CondStatus): Condition => {
    const c: Condition = { id: `${id}-c${++cid}`, group, text, status, updated: ymd(addDays(today, -(cid % 3))), docs: [], messages: [] };
    if (status !== "Outstanding") c.docs.push(`${group}_${cid}.pdf`);
    if (status === "Rejected") {
      c.reason = "Statement is missing page 3 of 4. Upload all pages.";
      c.messages.push({ from: "Underwriter", text: c.reason, at: `${c.updated}T14:00:00` });
    }
    return c;
  };
  (spec.ptd ?? []).forEach((st, k) => conds.push(mkCond("PTD", PTD[(k + i) % PTD.length], st)));
  const late = channel === "Non-Delegated" ? PTP : PTF;
  (spec.late ?? []).forEach((st, k) => conds.push(mkCond(channel === "Non-Delegated" ? "PTP" : "PTF", late[k % late.length], st)));

  const done = spec.stage >= S.DOCS || !!spec.cdSentAgo;
  const req: IcdRequirements = {
    titleCompany: MOCK_SETTINGS.approvedTitleCompanies[i % 3],
    titleStatus: "approved",
    invoices: { appraisal: true, credit: true, title: true },
    taxes: true, hoi: true, suspended: "",
    ...(done ? {} : spec.req),
  };

  const disclosure = spec.disclosure ?? (spec.stage <= 1 ? "Not disclosed" : spec.stage === 2 ? "LE sent, awaiting signature" : "LE signed");

  const loan: Loan = {
    id, borrower: spec.borrower, channel, purpose: spec.purpose ?? "Purchase",
    program: spec.program ?? "Conventional 30-yr fixed", amount: spec.amount, rate: spec.rate,
    loanOfficer: spec.lo ?? LOS_NAMES[i % LOS_NAMES.length],
    stage: spec.stage, stageEntered: entered.map(ymd),
    closing: closing && ymd(closing), lockExpires: lock && ymd(lock),
    appraisalReceived: spec.stage >= S.AWC ? ymd(addDays(entered[S.AWC] ?? today, -1)) : undefined,
    appraisalDue: spec.stage >= S.SETUP && spec.stage < S.AWC ? ymd(addDays(today, 4)) : undefined,
    cdSent: spec.cdSentAgo ? ymd(addDays(today, -spec.cdSentAgo)) : undefined,
    icdOrdered: spec.icdOrderedYesterday ? { day: ymd(prevOk(addDays(today, -1), deskBiz)), mins: 10 * 60 } : undefined,
    disclosure, conditions: conds, req, activity: [],
    side: spec.side && {
      type: spec.side.type, reason: spec.side.reason,
      date: ymd(addDays(today, -spec.side.ago)),
      due: spec.side.type === "Notice of Incomplete" ? ymd(addDays(today, 30 - spec.side.ago)) : undefined,
    },
    urla: undefined as unknown as Loan["urla"],
    fees: [],
    docs: [],
    packages: [],
    credit: [],
    aus: [],
    productId: productByName(spec.program ?? "Conventional 30-yr fixed")?.id ?? "C30",
    fico: spec.borrower === "Victor Alvarez" ? 682 : 690 + ((i * 37 + spec.amount / 1000) % 110),
    pricing: { lockDays: 30, comp: "LPC", ami100: false, escrowWaived: false, areaLimit: "", fhaAreaLimit: "", vaEligible: false, usdaEligible: false },
  };
  loan.urla = mockUrla(loan);
  loan.totalLoan = { amount: estimatedTotal(loan), base: loan.amount }; // as Encompass would have calculated it
  loan.fees = sampleFees(loan, spec.borrower === "Ethan Brooks"); // Ethan's origination fee pushes points and fees over the QM limit
  // credit: the report pulled at application (some sample loans have older reports, close to expiring)
  {
    const h = (i * 7919 + spec.amount) % 100, back = h < 20 ? 70 + (h % 30) : h % 4;
    loan.credit = [sampleReport(loan, ymd(addDays(toDate(loan.stageEntered[0]), -back)), VENDORS[i % VENDORS.length])];
    if (loan.stage >= 3 && !/Non-QM/.test(loan.program) && !/^USDA/.test(loan.program)) {
      const at = `${loan.stageEntered[3]}T11:20:00`;
      loan.aus.push(runEngine("DU", loan, at, "Broker"));
      loan.aus.push(runEngine("LPA", loan, at.replace("11:20", "11:24"), "Broker"));
      if (loan.stage >= 5) { const b = bestEngine(loan); if (b && loan.aus.find((r) => r.engine === b)!.status !== "bad") loan.ausChoice = b; }
    }
  }
  loan.packages = mockPackages(loan);
  loan.docs = mockDocs(loan);
  if (spec.borrower === "Brianna & Kyle Foster") {
    // after the Loan Estimate: appraisal went up and the title settlement fee rose, so a tolerance cure is due
    for (const f of loan.fees) { if (f.name === "Appraisal fee") f.amount = 725; if (f.name === "Title: settlement fee") f.amount = 950; }
  }
  loan.pricing.vaEligible = loan.urla.borrowers.some((b) => b.military.served === "Yes");
  // Locked loans carry the price they locked at, from the default sample sheet on the lock date.
  if (loan.lockExpires) {
    const exp = toDate(loan.lockExpires), days = [30, 45, 60].find((d) => addDays(exp, -d) <= today) ?? 60, on = addDays(exp, -days);
    const q = quote(defaultConfig(on), scenarioFromLoan(loan), loan.productId, loan.rate, { lockDays: days });
    loan.pricing.lockDays = days;
    loan.lock = { productId: loan.productId, rate: loan.rate, days, on: ymd(on), sheetId: `${sheetIdFor(on)}-1`,
      base: q.base, adj: q.adj, comp: q.comp, final: q.final, extensions: [], relocked: false };
  }
  return loan;
}

export function mockLoans(today: Date): Loan[] {
  return SPECS.map((s, i) => build(s, i, today));
}

export function createMockEncompass(getToday: () => Date): LosClient {
  return {
    async listLoans() { return mockLoans(getToday()); },
    async getLoan(id: string) { return mockLoans(getToday()).find((l) => l.id === id) ?? null; },
  };
}


/**
 * Browser sandbox only (no Encompass behind the screens): act as if Encompass recalculated the total loan amount
 * the moment the base amount changed. The real flow (estimate until Encompass answers) lives in lib/los/sync.ts.
 */
export const withEncompassTotal = (l: Loan): Loan =>
  l.totalLoan?.base === l.amount ? l : { ...l, totalLoan: { amount: estimatedTotal(l), base: l.amount } };
