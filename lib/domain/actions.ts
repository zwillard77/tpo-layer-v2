/**
 * What a partner (broker or correspondent processor) can do from the loan drawer.
 *
 * Each action has two parts:
 *  - check(): may this action happen right now? Returns a plain-English reason if not.
 *  - apply(): the change it makes to the loan. Pure: returns a new loan, never edits the old one.
 * runAction() does both. The LOS layer replays saved actions with apply() only, because a
 * check that passed when the action happened (e.g. "before the 4 PM cutoff") must not be re-judged later.
 */
import { chatClosedReason, chatProblem, isChatRole, type ChatRole } from "./chat";
import type { AusEngine, CocReason, DocPackage, DocPackageKind, IncomeLoanType, IncomeRecord, Condition, CreditReport, DocFolder, Loan, LoanDoc, PriceAdj, PricingInputs, LoanFee } from "../los/types";
import { productById } from "../pricing/products";
import { eligibility } from "../pricing/engine";
import { scenarioFromLoan } from "../pricing/scenario";
import { addDays, deskBiz, diff, fmt, stepFwd, toDate, ymd } from "./calendar";
import { S, STAGES, closedOut } from "./stages";
import { PAYERS, SECTIONS, disclosed } from "./fees";
import { CREDIT_LIFE_DAYS, VENDORS, cleanRef, newPull, refProblem, reissueFrom, repScore } from "./credit";
import { ENGINE_NAME, MAX_RUNS, cantRun, latestRun, runEngine } from "./aus";
import { KINDS, lc, blocker, canDraw, drawn, expiresFrom, isOpen, missingFrom } from "../docs/packages";
import { requiredDocs } from "../docs/requirements";
import { QUOTE_KINDS, quoteBlocker, smartFeesSandbox, withQuote } from "../fees/smartfees";
import { feeQuoteAccess } from "./partner";
import { applyFact, factProblem, type PricingFact } from "../pricing/facts";
import { buildRegisteredLoan, draftProblems, nextLoanId, type NewLoanDraft } from "../los/register";
export const COC_REASONS: CocReason[] = ["Changed circumstance affecting settlement charges", "Changed circumstance affecting eligibility", "Revisions requested by the consumer", "Interest rate locked", "Loan Estimate expired (10 business days)", "Delayed settlement on construction loan"];
import { FOLDERS, MAX_FILE_MB, authorLabel, authorOf, baseName, current, folderForCondition, guessFolder, matchForCondition, type Role } from "./docs";
import { type Ctx, icd, icdChecklist, selfSendsICD, uploaded } from "./pipeline";
import { afterSubmission, getAt, getPath, listDef, setPath, shortName, urlaLockedReason } from "./urla";
import { fieldLabel } from "./urlaSchema";

export type IcdItem = "taxes" | "hoi" | "inv:appraisal" | "inv:credit" | "inv:title";
export const ICD_ITEM_LABEL: Record<IcdItem, string> = {
  taxes: "property tax document", hoi: "homeowners insurance binder or quote",
  "inv:appraisal": "appraisal invoice", "inv:credit": "credit report invoice", "inv:title": "title fee sheet or invoice",
};

/** A file saved in the document store. The action log records only this description; the bytes stay in the store under `key`. */
export interface FileMeta { fileName: string; size: number; mime: string; key: string }

export type LoanAction = (
  | { type: "uploadCondition"; condId: string; fileName: string; file?: FileMeta }
  | { type: "submitConditions" }
  | { type: "message"; condId: string; text: string }
  | { type: "chat"; text: string; condId?: string; who: { name: string; role: ChatRole } } // loan chat (lib/domain/chat.ts)
  | { type: "uploadIcdItem"; item: IcdItem; fileName: string; file?: FileMeta }
  | { type: "addDoc"; folder: DocFolder; name: string; file: FileMeta; docId?: string } // docId = new version of that document
  | { type: "renameDoc"; docId: string; name: string }
  | { type: "moveDoc"; docId: string; folder: DocFolder }
  | { type: "reviewDoc"; docId: string; status: "Cleared" | "Rejected" | "Awaiting review"; reason?: string }
  | { type: "describeDoc"; docId: string; text: string }
  | { type: "commentDoc"; docId: string; text: string }
  | { type: "reissueCredit"; vendor: string; reference: string }
  | { type: "orderCredit"; vendor: string }
  | { type: "runAus"; engines: AusEngine[] }
  | { type: "chooseAus"; engine: AusEngine }
  | { type: "requestPackage"; kind: DocPackageKind; coc?: DocPackage["coc"]; note?: string }
  | { type: "drawPackage"; kind: DocPackageKind; coc?: DocPackage["coc"]; fromRequest?: string }
  | { type: "addForms"; packageId: string; reqIds: string[] }
  | { type: "sendPackage"; packageId: string }
  | { type: "signerEvent"; packageId: string; signer: number; event: "Viewed" | "Signed" }
  | { type: "cancelPackage"; packageId: string; reason: string }
  | { type: "orderFeeQuote"; kind: "Pre-qual" | "Full"; titleProvider?: string; owners: boolean }
  | { type: "applyFeeQuote"; quoteId: string; names: string[]; override?: { reason: string } }
  | { type: "setPricingFact"; fact: PricingFact }
  | { type: "registerLoan"; draft: NewLoanDraft } // creates the loan; handled by registerLoan()/replay, never on an existing loan
  | { type: "saveIncomeCalc"; record: Omit<IncomeRecord, "at" | "by"> }
  | { type: "updateIncomeCalc"; loanType?: IncomeLoanType; notes?: string; toggle?: { job: number; sec: "base" | "ot" | "bonus" | "comm" | "other"; key: "stabilized" | "justified"; value: boolean } }
  | { type: "orderIcd" }
  | { type: "requestLock" }                              // older lock-desk request, kept so saved history replays
  | { type: "selectRate"; productId: string; rate: number }
  | { type: "lockLoan"; productId: string; rate: number; days: number; sheetId: string; base: number; adj: PriceAdj[]; comp: number; final: number }
  | { type: "extendLock"; days: number; cost: number }
  | { type: "relock"; days: number; sheetId: string; base: number; adj: PriceAdj[]; comp: number; final: number }
  | { type: "setLoanAmount"; amount: number }
  | { type: "setPricing"; key: keyof PricingInputs; value: string | boolean | number }
  | { type: "setFee"; id: string; field: "amount" | "paidBy" | "affiliate" | "provider" | "name"; value: number | string | boolean }
  | { type: "addFee"; fee: Omit<LoanFee, "id" | "le"> }
  | { type: "removeFee"; id: string }
  | { type: "setUrla"; path: string; value: string | boolean }
  | { type: "addUrlaRow"; list: string }                 // list path, e.g. "assets", "borrowers.0.jobs", "reo.1.mortgages"
  | { type: "removeUrlaRow"; list: string; index: number }) & { as?: Role }; // as = who acted (sandbox role switch); older saved actions have none = broker

/** A saved action: what happened, to which loan, and when (Central Time). */
export interface ActionRecord { loanId: string; action: LoanAction; at: string; mins: number }

export type Result = { ok: true; loan: Loan; note: string } | { ok: false; error: string };

export const ALLOWED_FILE = /\.(pdf|jpe?g|png|tiff?)$/i;
export const MAX_MESSAGE = 1000;

const stamp = (c: Ctx) => `${ymd(c.now.day)}T${String(Math.floor(c.now.mins / 60)).padStart(2, "0")}:${String(c.now.mins % 60).padStart(2, "0")}`;
const cond = (l: Loan, id: string) => l.conditions.find((x) => x.id === id);
const canUpload = (x: Condition) => x.status === "Outstanding" || x.status === "Rejected" || x.status === "Uploaded";

const PRICING_LABEL: Record<keyof PricingInputs, string> = {
  lockDays: "lock period", comp: "broker compensation plan", ami100: "income at or under 100% of AMI", escrowWaived: "escrow waiver",
  areaLimit: "county conforming limit", fhaAreaLimit: "county FHA limit", vaEligible: "VA eligibility", usdaEligible: "USDA eligibility",
};
/** Locked = has a lock that hasn't expired. */
export const isLocked = (l: Loan, c: Ctx) => !!l.lock && !!l.lockExpires && diff(toDate(l.lockExpires), c.now.day) >= 0;
export const lockExpired = (l: Loan, c: Ctx) => !!l.lock && !!l.lockExpires && diff(toDate(l.lockExpires), c.now.day) < 0;

/** Returns null when the action is allowed, or the reason it isn't. */
export function check(l: Loan, a: LoanAction, c: Ctx): string | null {
  if (closedOut(l)) {
    // Only the loan chat stays open on a withdrawn, denied or cancelled loan, for 30 days (lib/domain/chat.ts).
    if (a.type !== "chat") return `This loan is ${l.side!.type.toLowerCase()}. No changes can be made.`;
    const closedChat = chatClosedReason(l, c.now.day);
    if (closedChat) return closedChat;
  }
  switch (a.type) {
    case "setUrla": {
      const locked = urlaLockedReason(l); if (locked) return locked;
      const before = getPath(l.urla, a.path);
      if (before === undefined) return "That isn't a field on the application.";
      if (typeof before !== typeof a.value) return "That value doesn't fit this field.";
      if (typeof a.value === "string" && a.value.length > (a.path === "continuation" ? 5000 : 200)) return "That's too long for this field.";
      if (/ssnLast4$/.test(a.path) && typeof a.value === "string" && !/^\d{0,4}$/.test(a.value)) return "Only the last 4 digits of an SSN can be saved in the sandbox.";
      if (before === a.value) return "Nothing changed.";
      return null;
    }
    case "addUrlaRow": {
      const locked = urlaLockedReason(l); if (locked) return locked;
      const d = listDef(a.list), rows = getAt(l.urla, a.list);
      if (!d || !Array.isArray(rows)) return "That list isn't on the application.";
      if (rows.length >= d.max) return `That's the most ${d.noun}s this section allows (${d.max}).`;
      return null;
    }
    case "removeUrlaRow": {
      const locked = urlaLockedReason(l); if (locked) return locked;
      const d = listDef(a.list), rows = getAt(l.urla, a.list);
      if (!d || !Array.isArray(rows) || !rows[a.index]) return "That row isn't there.";
      if (d.minKeep && a.index < d.minKeep) return `The first ${d.noun} can't be removed.`;
      return null;
    }
    case "uploadCondition": {
      const x = cond(l, a.condId);
      if (!x) return "That condition isn't on this loan.";
      if (!canUpload(x)) return `This condition is ${x.status.toLowerCase()}. Nothing to upload.`;
      if (!ALLOWED_FILE.test(a.fileName)) return "Upload a PDF, JPG, PNG or TIFF file.";
      return a.file ? fileError(a.file) : null;
    }
    case "submitConditions":
      if (!uploaded(l).length) return "Upload at least one document before submitting.";
      return null;
    case "message": {
      if (!cond(l, a.condId)) return "That condition isn't on this loan.";
      const t = a.text.trim();
      if (!t) return "Type a message first.";
      if (t.length > MAX_MESSAGE) return `Keep messages under ${MAX_MESSAGE} characters.`;
      return chatProblem(t);
    }
    case "chat": {
      if (a.condId && !cond(l, a.condId)) return "That condition isn't on this loan.";
      if (!a.who?.name?.trim() || !isChatRole(a.who.role)) return "Only brokers, processors and lender staff can post in the loan chat.";
      return chatProblem(a.text);
    }
    case "uploadIcdItem": {
      if (!ALLOWED_FILE.test(a.fileName)) return "Upload a PDF, JPG, PNG or TIFF file.";
      const q = l.req;
      const have = a.item === "taxes" ? q.taxes : a.item === "hoi" ? q.hoi : q.invoices[a.item.slice(4) as keyof typeof q.invoices];
      if (have) return "That item is already uploaded.";
      return a.file ? fileError(a.file) : null;
    }
    case "orderIcd": {
      const m = icd(l, c);
      if (!m) return "The ICD can't be ordered at this stage.";
      if (selfSendsICD(l, c)) return "Your company sends its own ICD on non-delegated loans.";
      if (m.state === "ordered" || m.state === "sent") return "The ICD has already been ordered.";
      const open = icdChecklist(l, c).filter((x) => !x.ok);
      if (open.length) return `Clear the sign-off first: ${open.map((x) => x.short).join(", ")}.`;
      return null;
    }
    case "requestLock":
      if (l.stage >= S.FUNDED) return "The loan has funded. Locks no longer apply.";
      if (l.lockRequest) return "A request is already with the lock desk.";
      return null;
    case "selectRate":
    case "lockLoan": {
      if (l.stage >= S.FUNDED) return "The loan has funded. Pricing no longer applies.";
      if (isLocked(l, c)) return "The loan is locked. Extend it, or ask the lock desk for a change.";
      if (lockExpired(l, c)) return "The lock expired. Relock it at worst-case pricing.";
      const p = productById(a.productId);
      if (!p) return "That product isn't offered.";
      if (!(a.rate > 0)) return "Pick a rate.";
      if (c.pricing) {
        const e = eligibility(c.pricing, scenarioFromLoan(l, { rate: a.rate }), p);
        if (!e.ok) return `${p.name} isn't eligible: ${e.reasons[0]}`;
        if (a.type === "lockLoan" && !c.pricing.lock.days.includes(a.days)) return "Pick one of the lender's lock periods.";
      }
      return null;
    }
    case "extendLock": {
      if (!l.lock || !l.lockExpires) return "The loan isn't locked.";
      if (l.stage >= S.FUNDED) return "The loan has funded. Locks no longer apply.";
      const used = l.lock.extensions.reduce((t, x) => t + x.days, 0), max = c.pricing?.lock.extMax ?? 30;
      if (!(a.days > 0)) return "Pick how many days to extend.";
      if (used + a.days > max) return `Extensions are limited to ${max} days in total (${used} used).`;
      return null;
    }
    case "relock": {
      if (!l.lock || !l.lockExpires) return "The loan isn't locked.";
      if (!lockExpired(l, c)) return "The lock hasn't expired. Extend it instead.";
      return null;
    }
    case "setPricingFact": {
      if (isLocked(l, c)) return "The loan is locked. Changes to pricing inputs go to the lock desk.";
      return factProblem(l, a.fact);
    }
    case "setLoanAmount": {
      if (l.stage >= S.CTC) return "The loan is clear to close. Ask your account executive to change the loan amount.";
      if (isLocked(l, c)) return "The loan is locked. A loan amount change goes to the lock desk.";
      if (!(a.amount >= 10000 && a.amount <= 5000000)) return "Enter a loan amount between $10,000 and $5,000,000.";
      if (Math.round(a.amount) === l.amount) return "Nothing changed.";
      return null;
    }
    case "setFee": {
      if (l.stage >= S.FUNDED) return "The loan has funded. Fees can't change.";
      const f = l.fees.find((x) => x.id === a.id);
      if (!f) return "That fee isn't on this loan.";
      if (a.field === "amount" && !(typeof a.value === "number" && isFinite(a.value) && Math.abs(a.value) < 1e6 && (a.value >= 0 || f.name === "Aggregate adjustment"))) return "Enter an amount of $0 or more.";
      if (a.field === "paidBy" && !(PAYERS as string[]).includes(String(a.value))) return "Pick who pays.";
      if (a.field === "affiliate" && typeof a.value !== "boolean") return "That value doesn't fit.";
      if ((a.field === "provider" || a.field === "name") && typeof a.value !== "string") return "That value doesn't fit.";
      if (a.field === "name" && !String(a.value).trim()) return "Enter a fee name.";
      if (a.field === "provider" && String(a.value).length > 120) return "That provider name is too long.";
      const v = typeof a.value === "string" ? a.value.trim() : a.value;
      if (f[a.field] === v) return "Nothing changed.";
      return null;
    }
    case "addFee": {
      if (l.stage >= S.FUNDED) return "The loan has funded. Fees can't change.";
      const f = a.fee;
      if (!f || !f.name?.trim()) return "Enter a fee name.";
      if (!SECTIONS.includes(f.sec)) return "Pick a section.";
      if (!(typeof f.amount === "number" && isFinite(f.amount) && Math.abs(f.amount) < 1e6)) return "Enter an amount.";
      if (f.amount < 0 && f.name !== "Aggregate adjustment") return "Enter an amount of $0 or more.";
      if (!(PAYERS as string[]).includes(f.paidBy)) return "Pick who pays.";
      if (!["0%", "10%", "No limit"].includes(f.tol)) return "Pick a tolerance.";
      if (l.fees.length >= 80) return "This loan already has 80 fees.";
      return null;
    }
    case "removeFee": {
      if (l.stage >= S.FUNDED) return "The loan has funded. Fees can't change.";
      if (!l.fees.some((x) => x.id === a.id)) return "That fee isn't on this loan.";
      return null;
    }
    case "addDoc": {
      if (!FOLDERS.includes(a.folder)) return "Pick a folder.";
      if (!a.name?.trim()) return "Enter a document name.";
      if (a.name.trim().length > 120) return "That name is too long.";
      const fe = fileError(a.file);
      if (fe) return fe;
      if (a.docId && !l.docs.some((d) => d.id === a.docId)) return "That document isn't in this loan file.";
      return null;
    }
    case "renameDoc": {
      const d = l.docs.find((x) => x.id === a.docId);
      if (!d) return "That document isn't in this loan file.";
      if (!a.name?.trim()) return "Enter a document name.";
      if (a.name.trim().length > 120) return "That name is too long.";
      if (a.name.trim() === d.name) return "Nothing changed.";
      return null;
    }
    case "reviewDoc": {
      const d = l.docs.find((x) => x.id === a.docId);
      if (!d) return "That document isn't in this loan file.";
      if (a.as !== "uw") return "Only the lender's underwriter can clear or reject documents.";
      if (!["Cleared", "Rejected", "Awaiting review"].includes(a.status)) return "Pick Cleared or Rejected.";
      if (a.status === "Rejected" && !a.reason?.trim()) return "Give a reason, so the broker knows what to fix.";
      if ((a.reason ?? "").length > 500) return "Keep the reason under 500 characters.";
      const cur = d.review && d.review.v === current(d).v ? d.review.status : "Awaiting review";
      if (cur === a.status && a.status !== "Rejected") return "Nothing changed.";
      return null;
    }
    case "describeDoc": {
      const d = l.docs.find((x) => x.id === a.docId);
      if (!d) return "That document isn't in this loan file.";
      if (a.text.length > 1000) return "Keep the description under 1,000 characters.";
      if (a.text.trim() === (d.description ?? "")) return "Nothing changed.";
      return null;
    }
    case "commentDoc": {
      if (!l.docs.some((x) => x.id === a.docId)) return "That document isn't in this loan file.";
      if (!a.text?.trim()) return "Type a comment.";
      if (a.text.length > 2000) return "Keep comments under 2,000 characters.";
      return null;
    }
    case "reissueCredit": {
      if (l.stage >= S.FUNDED || closedOut(l)) return "The loan is closed. Credit can't change.";
      if (!VENDORS.includes(a.vendor)) return "Pick the credit agency that pulled the report.";
      const rp = refProblem(a.reference); if (rp) return rp;
      if (l.credit.some((r) => r.id === cleanRef(a.reference))) return "That report is already on this loan.";
      const r = reissueFrom(l, a.vendor, a.reference, stamp(c), authorOf(a.as)), age = diff(c.now.day, toDate(r.pulled));
      if (age > CREDIT_LIFE_DAYS) return `That report was pulled ${age} days ago, past the ${CREDIT_LIFE_DAYS}-day limit. Order a new report instead.`;
      return null;
    }
    case "orderCredit": {
      if (l.stage >= S.FUNDED || closedOut(l)) return "The loan is closed. Credit can't change.";
      if (!VENDORS.includes(a.vendor)) return "Pick a credit agency.";
      if (l.credit.some((r) => r.kind === "New pull" && r.pulled === ymd(c.now.day))) return "A new report was already pulled today.";
      return null;
    }
    case "runAus": {
      const why = cantRun(l, c.now.day); if (why) return why;
      if (!a.engines?.length || a.engines.some((e) => e !== "DU" && e !== "LPA")) return "Pick DU, LPA or both.";
      for (const e of a.engines) if (l.aus.filter((r) => r.engine === e).length >= MAX_RUNS) return `${ENGINE_NAME[e]} has been run ${MAX_RUNS} times on this loan. Talk to your account executive.`;
      return null;
    }
    case "requestPackage":
    case "drawPackage": {
      if (!KINDS.includes(a.kind)) return "Pick a package.";
      const req = a.type === "drawPackage" && a.fromRequest ? l.packages.find((p) => p.id === a.fromRequest) : undefined;
      if (a.type === "drawPackage" && a.fromRequest && (!req || req.status !== "Requested")) return "That request isn't open.";
      if (!req) { const b = blocker(l, a.kind, c.now.day); if (b) return b; }
      if (a.type === "drawPackage" && !canDraw(l, c.partner, a.kind, a.as)) return `The lender draws the ${lc(a.kind)} for your company. Request it instead.`;
      if (a.type === "requestPackage" && canDraw(l, c.partner, a.kind, a.as) && a.as === "uw") return "The lender draws packages directly.";
      if (a.kind === "Redisclosure" && !req) {
        if (!a.coc || !COC_REASONS.includes(a.coc.reason)) return "Pick the change of circumstance.";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(a.coc.date) || a.coc.date > ymd(c.now.day)) return "Enter the date you learned of the change (today or earlier).";
        if (!a.coc.note?.trim()) return "Describe what changed, for the file.";
        const due = stepFwd(toDate(a.coc.date), 3, deskBiz);
        if (c.now.day > due) return `A revised LE must go out within 3 business days of learning of the change (by ${fmt(due)}). That's passed, so this change can't be passed to the borrower.`;
      }
      return null;
    }
    case "addForms": {
      const p = l.packages.find((x) => x.id === a.packageId);
      if (!p || p.status !== "Drawn") return "Forms can only be added before the package is sent.";
      if (!canDraw(l, c.partner, p.kind, a.as)) return "The lender manages this package.";
      const reqs = new Set(requiredDocs(l, p.kind).map((r) => r.id));
      if (!a.reqIds.length || a.reqIds.some((id) => !reqs.has(id) || p.docs.some((d) => d.reqId === id))) return "Pick documents that are missing from the package.";
      return null;
    }
    case "sendPackage": {
      const p = l.packages.find((x) => x.id === a.packageId);
      if (!p || p.status !== "Drawn") return "Only a drawn package can be sent.";
      if (!canDraw(l, c.partner, p.kind, a.as)) return "The lender sends this package.";
      const miss = missingFrom(l, p);
      if (miss.length) return `Add the missing document${miss.length > 1 ? "s" : ""} first: ${miss.map((m) => m.name).join(", ")}.`;
      if (p.audit.some((x) => x.lv === "stop")) return "Clear the audit stops first.";
      return null;
    }
    case "signerEvent": {
      const p = l.packages.find((x) => x.id === a.packageId);
      if (!p || p.status !== "Sent") return "That package isn't out for signature.";
      const sg = p.signers[a.signer];
      if (!sg) return "That signer isn't on the package.";
      if (sg.status === "Signed") return "Already signed.";
      if (a.event === "Viewed" && sg.status === "Viewed") return "Already viewed.";
      if (p.expires && ymd(c.now.day) > p.expires) return "The eSign invitation has expired. Cancel and send a new package.";
      return null;
    }
    case "cancelPackage": {
      const p = l.packages.find((x) => x.id === a.packageId);
      if (!p || !isOpen(p)) return "Only an open package can be cancelled.";
      if (!a.reason?.trim()) return "Give a reason.";
      if (p.status !== "Requested" && !canDraw(l, c.partner, p.kind, a.as)) return "The lender manages this package.";
      return null;
    }
    case "registerLoan": return "This loan is already registered.";
    case "orderFeeQuote": {
      if (!QUOTE_KINDS.includes(a.kind)) return "Pick a pre-qual or full quote.";
      if (feeQuoteAccess(l, c.partner, a.as) === "None") return "The lender orders SmartFees quotes for your company.";
      return quoteBlocker(l, a) || null;
    }
    case "applyFeeQuote": {
      if (l.stage >= S.FUNDED) return "The loan has funded. Fees can't change.";
      const q = (l.feeQuotes ?? []).find((x) => x.id === a.quoteId);
      if (!q) return "That quote isn't on this loan.";
      if (!a.names.length || a.names.some((n) => !q.lines.some((x) => x.name === n))) return "Pick the fees to apply.";
      if (q !== (l.feeQuotes ?? []).at(-1)) return "Apply the newest quote. Order a new one if the loan changed.";
      if (q.applied) return "This quote has already been applied.";
      if (feeQuoteAccess(l, c.partner, a.as) !== "Order and apply") return "The lender applies SmartFees quotes for your company.";
      if (disclosed(l) && !a.override) return a.as === "uw" ? "The Loan Estimate has gone out. A quote can only be applied with an override." : "The Loan Estimate has gone out. Only the lender can apply a quote now, by override.";
      if (a.override && !disclosed(l)) return "No override needed: the Loan Estimate hasn't gone out.";
      if (a.override && a.as !== "uw") return "Only the lender can override after the Loan Estimate.";
      if (a.override && a.override.reason.trim().length < 5) return "Say why you're overriding (a few words).";
      return null;
    }
    case "saveIncomeCalc": {
      if (l.stage >= S.FUNDED || closedOut(l)) return "The loan is closed.";
      const r = a.record;
      if (!r || !["FNMA", "FHLMC", "FHA", "VA", "USDA"].includes(r.loanType) || !r.state || !Array.isArray(r.state.jobs)) return "The income calculation didn't finish. Run it again.";
      if (r.state.jobs.length > 4) return "Only 4 employments fit on the worksheet.";
      return null;
    }
    case "updateIncomeCalc": {
      if (!l.income) return "Run the income calculator first.";
      if (a.loanType && !["FNMA", "FHLMC", "FHA", "VA", "USDA"].includes(a.loanType)) return "Pick a loan type.";
      if (a.notes != null && a.notes.length > 2000) return "Keep notes under 2,000 characters.";
      if (a.toggle && !l.income.state.jobs[a.toggle.job]) return "That employment isn't on the calculation.";
      return null;
    }
    case "chooseAus": {
      const r = latestRun(l, a.engine);
      if (!r) return `Run ${ENGINE_NAME[a.engine]} first.`;
      if (r.status === "bad") return `${r.rec} can't be submitted. Fix the loan and rerun, or use the other engine.`;
      if (l.ausChoice === a.engine) return "Already chosen.";
      return null;
    }
    case "moveDoc": {
      const d = l.docs.find((x) => x.id === a.docId);
      if (!d) return "That document isn't in this loan file.";
      if (!FOLDERS.includes(a.folder)) return "Pick a folder.";
      if (d.folder === a.folder) return "It's already in that folder.";
      return null;
    }
    case "setPricing": {
      if (l.stage >= S.FUNDED) return "The loan has funded. Pricing no longer applies.";
      if (!(a.key in l.pricing)) return "That isn't a pricing input.";
      if (typeof l.pricing[a.key] !== typeof a.value) return "That value doesn't fit this input.";
      if (l.pricing[a.key] === a.value) return "Nothing changed.";
      return null;
    }
  }
}

/** The change itself. Assumes check() passed (or is being replayed). */
export function apply(l: Loan, a: LoanAction, at: string, mins: number): { loan: Loan; note: string } {
  const loan: Loan = structuredClone(l);
  const log = (text: string) => loan.activity.push({ at, text });
  let note = "";
  const after = afterSubmission(l) ? " (after submission to underwriting)" : "";
  switch (a.type) {
    case "setUrla": {
      loan.urla = setPath(loan.urla, a.path, a.value);
      log(`1003 edit: ${fieldLabel(loan, a.path)}${after}`);
      note = "Saved.";
      break;
    }
    case "addUrlaRow": {
      const d = listDef(a.list), rows = getAt(loan.urla, a.list);
      if (!d || !Array.isArray(rows)) throw new Error("No such list");
      rows.push(d.blank());
      log(`1003 edit: added ${d.noun === "borrower" ? "a borrower" : `a ${d.noun}`}${after}`);
      note = d.noun === "borrower" ? "Borrower added. Fill in their sections." : `Added a ${d.noun}. Fill in the details.`;
      break;
    }
    case "removeUrlaRow": {
      const d = listDef(a.list), rows = getAt(loan.urla, a.list);
      if (!d || !Array.isArray(rows) || !rows[a.index]) throw new Error("No such row");
      const gone = rows.splice(a.index, 1)[0] as Record<string, unknown>;
      const name = d.noun === "borrower" ? shortName(gone as never, a.index) : String(gone.institution || gone.creditor || gone.employer || gone.street || "");
      log(`1003 edit: removed ${d.noun}${name ? ` (${name})` : ""}${after}`);
      note = "Removed.";
      break;
    }
    case "uploadCondition": {
      const x = cond(loan, a.condId)!;
      x.docs.push(a.fileName);
      fileIntoDocs(loan, a.file ?? noFile(a.fileName), at, { condId: x.id, folder: folderForCondition(x.text), source: "Condition", as: a.as });
      x.status = "Uploaded";
      x.updated = at.slice(0, 10);
      log(`Uploaded ${a.fileName} for: ${x.text}`);
      note = "Uploaded. Nothing is sent until you press Submit conditions.";
      break;
    }
    case "submitConditions": {
      const items = uploaded(loan);
      items.forEach((x) => { x.status = "Submitted"; x.reason = undefined; x.updated = at.slice(0, 10); });
      const groups = new Set(items.map((x) => x.group));
      const to = groups.has("PTP") && !groups.has("PTD") ? "purchase review" : "underwriting";
      const verb = loan.stage === S.CSU ? "Resubmitted" : "Submitted";
      log(`${verb} ${items.length} condition${items.length === 1 ? "" : "s"} to ${to}`);
      note = `${verb} ${items.length} condition${items.length === 1 ? "" : "s"} to ${to}.`;
      // Any prior-to-docs submission (even a partial one) sends the file back to underwriting.
      if (loan.stage === S.AWC && groups.has("PTD")) {
        loan.stage = S.CSU;
        loan.stageEntered[S.CSU] = at.slice(0, 10);
        log(`Moved to ${STAGES[S.CSU].name}`);
        note += ` The loan moved to ${STAGES[S.CSU].name}.`;
      }
      break;
    }
    case "message": {
      const x = cond(loan, a.condId)!;
      x.messages.push({ from: "You", text: a.text.trim(), at });
      log(`Messaged the underwriter about: ${x.text}`);
      note = "Message sent to the underwriter.";
      break;
    }
    case "chat": {
      // A condition-tagged message lives on the condition (so it shows there too); others go in the loan chat.
      const m = { from: a.who.name.trim(), role: a.who.role, text: a.text.trim(), at };
      if (a.condId) cond(loan, a.condId)!.messages.push(m);
      else loan.chat = [...(loan.chat ?? []), m];
      note = "Message posted.";
      break;
    }
    case "uploadIcdItem": {
      if (a.item === "taxes") loan.req.taxes = true;
      else if (a.item === "hoi") loan.req.hoi = true;
      else loan.req.invoices[a.item.slice(4) as keyof Loan["req"]["invoices"]] = true;
      fileIntoDocs(loan, a.file ?? noFile(a.fileName), at, { folder: guessFolder(ICD_ITEM_LABEL[a.item]), source: "ICD item", as: a.as, name: ICD_ITEM_LABEL[a.item][0].toUpperCase() + ICD_ITEM_LABEL[a.item].slice(1) });
      log(`Uploaded ${a.fileName} (${ICD_ITEM_LABEL[a.item]})`);
      note = `Uploaded the ${ICD_ITEM_LABEL[a.item]}.`;
      break;
    }
    case "orderIcd":
      loan.icdOrdered = { day: at.slice(0, 10), mins };
      log("Ordered the Initial Closing Disclosure");
      note = "ICD ordered. The disclosure desk has it.";
      break;
    case "selectRate": {
      const p = productById(a.productId)!, changed = loan.productId !== a.productId;
      loan.productId = a.productId; loan.program = p.name; loan.rate = a.rate;
      log(`${changed ? `Product changed to ${p.name}; rate` : "Rate"} set to ${a.rate.toFixed(3)}% (floating)`);
      note = `Rate set to ${a.rate.toFixed(3)}%. The loan is still floating.`;
      break;
    }
    case "lockLoan": {
      const p = productById(a.productId)!, day = at.slice(0, 10);
      loan.productId = a.productId; loan.program = p.name; loan.rate = a.rate;
      loan.pricing.lockDays = a.days;
      loan.lock = { productId: a.productId, rate: a.rate, days: a.days, on: day, sheetId: a.sheetId, base: a.base, adj: a.adj, comp: a.comp, final: a.final, extensions: [], relocked: false };
      loan.lockExpires = ymd(addDays(toDate(day), a.days));
      loan.lockRequest = undefined;
      log(`Locked ${p.name} at ${a.rate.toFixed(3)}% for ${a.days} days (sheet ${a.sheetId}, price ${a.final.toFixed(3)})`);
      note = `Locked at ${a.rate.toFixed(3)}% through ${fmt(addDays(toDate(day), a.days))}.`;
      break;
    }
    case "extendLock": {
      const lk = loan.lock!, exp = addDays(toDate(loan.lockExpires!), a.days);
      lk.extensions.push({ days: a.days, cost: a.cost, on: at.slice(0, 10) });
      lk.final = Math.round((lk.final - a.cost) * 1000) / 1000;
      loan.lockExpires = ymd(exp);
      loan.lockRequest = undefined;
      log(`Lock extended ${a.days} days to ${fmt(exp)} (cost ${a.cost.toFixed(3)})`);
      note = `Lock extended to ${fmt(exp)}. Cost ${a.cost.toFixed(3)} points.`;
      break;
    }
    case "relock": {
      const day = at.slice(0, 10), exp = addDays(toDate(day), a.days);
      loan.lock = { ...loan.lock!, days: a.days, on: day, sheetId: a.sheetId, base: a.base, adj: a.adj, comp: a.comp, final: a.final, extensions: [], relocked: true };
      loan.lockExpires = ymd(exp);
      log(`Relocked at ${loan.rate.toFixed(3)}% for ${a.days} days at worst-case price ${a.final.toFixed(3)}`);
      note = `Relocked through ${fmt(exp)}.`;
      break;
    }
    case "setPricingFact": {
      log(applyFact(loan, a.fact) + after);
      note = "Saved. Pricing and the 1003 recalculate.";
      break;
    }
    case "setLoanAmount": {
      const before = loan.amount;
      loan.amount = Math.round(a.amount);
      log(`Loan amount changed from $${before.toLocaleString("en-US")} to $${loan.amount.toLocaleString("en-US")}`);
      note = "Loan amount updated. Pricing and the 1003 recalculate.";
      break;
    }
    case "setFee": {
      const f = loan.fees.find((x) => x.id === a.id)!;
      const v = a.field === "amount" ? Math.round((a.value as number) * 100) / 100 : typeof a.value === "string" ? a.value.trim() : a.value;
      const before = f.name;
      (f as unknown as Record<string, unknown>)[a.field] = v;
      if (a.field === "amount" && !disclosed(loan)) f.le = f.amount; // before the Loan Estimate goes out, the estimate moves with the fee
      log(`Fee changed: ${before} (${a.field === "amount" ? `$${f.amount.toLocaleString("en-US")}` : a.field === "paidBy" ? `paid by ${f.paidBy.toLowerCase()}`
        : a.field === "provider" ? `provider ${f.provider || "cleared"}` : a.field === "name" ? `renamed to ${f.name}` : f.affiliate ? "affiliate" : "not an affiliate"})`);
      note = "Fee saved. Totals, tolerance and compliance updated.";
      break;
    }
    case "addFee": {
      const id = `add-${loan.activity.length}-${loan.fees.length}`;
      const amount = Math.round(a.fee.amount * 100) / 100;
      loan.fees.push({ ...a.fee, name: a.fee.name.trim(), provider: a.fee.provider.trim(), amount, id, le: disclosed(loan) ? null : amount });
      log(`Fee added: ${a.fee.name.trim()} ($${amount.toLocaleString("en-US")})`);
      note = disclosed(loan) ? "Fee added. It wasn't on the Loan Estimate, so check tolerance." : "Fee added.";
      break;
    }
    case "addDoc": {
      const d = a.docId ? loan.docs.find((x) => x.id === a.docId)! : undefined;
      if (d) {
        d.versions.push(version(d, a.file, at, a.as));
        log(`Uploaded version ${d.versions.length} of ${d.name} (${a.file.fileName})`);
        note = `Saved as version ${d.versions.length} of ${d.name}.`;
      } else {
        loan.docs.push({ id: docId(loan), name: a.name.trim(), folder: a.folder, source: "Direct upload", versions: [version(null, a.file, at, a.as)] });
        log(`Uploaded ${a.file.fileName} to ${a.folder}`);
        note = `Saved to ${a.folder}.`;
      }
      break;
    }
    case "renameDoc": {
      const d = loan.docs.find((x) => x.id === a.docId)!, before = d.name;
      d.name = a.name.trim();
      log(`Renamed document ${before} to ${d.name}`);
      note = "Document renamed.";
      break;
    }
    case "moveDoc": {
      const d = loan.docs.find((x) => x.id === a.docId)!;
      log(`Moved ${d.name} from ${d.folder} to ${a.folder}`);
      d.folder = a.folder;
      note = `Moved to ${a.folder}.`;
      break;
    }
    case "reviewDoc": {
      const d = loan.docs.find((x) => x.id === a.docId)!, v = current(d).v;
      if (a.status === "Awaiting review") { delete d.review; log(`Underwriter reopened ${d.name} for review`); note = "Back to awaiting review."; break; }
      d.review = { status: a.status, v, at, by: "Underwriter", ...(a.status === "Rejected" ? { reason: a.reason!.trim() } : {}) };
      log(a.status === "Cleared" ? `Underwriter cleared ${d.name} (v${v})` : `Underwriter rejected ${d.name} (v${v}): ${a.reason!.trim()}`);
      note = a.status === "Cleared" ? "Document cleared." : "Document rejected. The broker sees the reason.";
      break;
    }
    case "describeDoc": {
      const d = loan.docs.find((x) => x.id === a.docId)!;
      d.description = a.text.trim() || undefined;
      log(`Description ${d.description ? "updated" : "removed"}: ${d.name}`);
      note = "Description saved.";
      break;
    }
    case "commentDoc": {
      const d = loan.docs.find((x) => x.id === a.docId)!;
      (d.comments ??= []).push({ at, by: authorOf(a.as), text: a.text.trim() });
      log(`${authorLabel(authorOf(a.as))} commented on ${d.name}`);
      note = "Comment added.";
      break;
    }
    case "reissueCredit":
    case "orderCredit": {
      const r: CreditReport = a.type === "reissueCredit" ? reissueFrom(loan, a.vendor, a.reference, at, authorOf(a.as)) : newPull(loan, a.vendor, at, authorOf(a.as));
      const before = loan.fico;
      loan.credit.push(r);
      loan.fico = repScore(r) ?? loan.fico;
      loan.docs.push({ id: docId(loan), name: `Credit report ${r.id} (${r.kind.toLowerCase()})`, folder: "Credit", source: "Lender",
        versions: [{ v: 1, fileName: `credit_${r.id}.pdf`, size: 61_440, mime: "application/pdf", key: `sample:credit-${r.id}`, at, by: "Lender" }] });
      log(`${a.type === "reissueCredit" ? `Reissued credit report ${r.id} from ${r.vendor}` : `Ordered a new credit report (${r.id}) from ${r.vendor}`}. Representative score ${loan.fico}${loan.fico !== before ? ` (was ${before})` : ""}.`);
      note = `Credit report ${r.id} added. Representative score ${loan.fico}${loan.fico !== before ? `, was ${before}: pricing and AUS use the new score` : ""}.`;
      break;
    }
    case "runAus": {
      const out: string[] = [];
      for (const e of a.engines) {
        const r = runEngine(e, loan, at, authorOf(a.as));
        loan.aus.push(r);
        loan.docs.push({ id: docId(loan), name: `${e} findings, submission ${r.n}`, folder: "Underwriting", source: "Lender",
          versions: [{ v: 1, fileName: `${e}_findings_${r.n}.pdf`, size: 88_064, mime: "application/pdf", key: `sample:aus-${r.id}`, at, by: "Lender" }] });
        out.push(`${e}: ${r.rec}`);
      }
      log(`Ran ${a.engines.join(" and ")}. ${out.join("; ")}`);
      note = out.join(" · ");
      break;
    }
    case "requestPackage": {
      loan.packages.push({ id: `REQ-${loan.activity.length}`, kind: a.kind, status: "Requested", requestedAt: at, requestedBy: authorOf(a.as), coc: a.coc, docs: [], signers: [], audit: [] });
      if (a.kind === "Initial CD" && !loan.icdOrdered) loan.icdOrdered = { day: at.slice(0, 10), mins: Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16)) };
      log(`Requested ${lc(a.kind)} from the lender${a.coc ? ` (${a.coc.reason})` : ""}`);
      note = `${a.kind} requested. The lender's desk draws it in DocMagic.`;
      break;
    }
    case "drawPackage": {
      const i = a.fromRequest ? loan.packages.findIndex((p) => p.id === a.fromRequest) : -1;
      const p = drawn(loan, a.kind, at, authorOf(a.as), i >= 0 ? loan.packages[i] : undefined, a.coc);
      if (i >= 0) loan.packages[i] = p; else loan.packages.push(p);
      const miss = missingFrom(loan, p);
      log(`Drew ${lc(a.kind)} in DocMagic (${p.id}), ${p.docs.length} documents${miss.length ? `, ${miss.length} missing` : ""}`);
      note = miss.length ? `Drawn. ${miss.length} required document${miss.length > 1 ? "s are" : " is"} missing from the DocMagic package: review before sending.` : "Drawn. Review the package, then send it for signature.";
      break;
    }
    case "addForms": {
      const p = loan.packages.find((x) => x.id === a.packageId)!, reqs = requiredDocs(loan, p.kind);
      for (const id of a.reqIds) { const r = reqs.find((x) => x.id === id)!; p.docs.push({ reqId: r.id, name: r.name, form: r.form, sign: r.sign, added: true }); }
      log(`Added ${a.reqIds.length} form${a.reqIds.length > 1 ? "s" : ""} to DocMagic package ${p.id}`);
      note = "Added to the package.";
      break;
    }
    case "sendPackage": {
      const p = loan.packages.find((x) => x.id === a.packageId)!;
      p.status = "Sent"; p.sentAt = at; p.expires = expiresFrom(at);
      p.signers = p.signers.map((s) => ({ ...s, status: "Sent" as const, at }));
      if (p.kind === "Initial disclosures") loan.disclosure = "LE sent, awaiting signature";
      if (p.kind === "Redisclosure") loan.disclosure = "Revised LE sent";
      if (p.kind === "Initial CD") { loan.disclosure = "CD sent, awaiting signature"; loan.cdSent = at.slice(0, 10); }
      log(`Sent ${lc(p.kind)} (${p.id}) for eSign to ${p.signers.map((s) => s.name).join(", ")}`);
      note = `Sent for signature. Invitations expire ${fmt(toDate(p.expires))}.`;
      break;
    }
    case "signerEvent": {
      const p = loan.packages.find((x) => x.id === a.packageId)!, sg = p.signers[a.signer];
      sg.status = a.event; sg.at = at;
      log(`${sg.name} ${a.event === "Signed" ? "signed" : "opened"} the ${lc(p.kind)} (${p.id})`);
      note = `${sg.name} ${a.event === "Signed" ? "signed" : "opened the package"}.`;
      if (p.signers.every((s) => s.status === "Signed")) {
        p.status = "Signed"; p.completedAt = at;
        if (p.kind === "Initial disclosures" || p.kind === "Redisclosure") loan.disclosure = "LE signed";
        if (p.kind === "Initial CD") loan.disclosure = "CD signed";
        const folder = p.kind === "Closing package" ? "Title and closing" : "Disclosures";
        loan.docs.push({ id: docId(loan), name: `${p.kind}, signed (${p.id})`, folder, source: "Lender",
          versions: [{ v: 1, fileName: `${p.kind.replace(/\s+/g, "_")}_${p.id}_signed.pdf`, size: 140_000 + p.docs.length * 9_000, mime: "application/pdf", key: `sample:pkg:${p.id}`, at, by: "Lender" }] });
        log(`All signatures in: ${lc(p.kind)} (${p.id}) filed to Documents`);
        note = "Everyone has signed. The signed package is in Documents.";
      }
      break;
    }
    case "cancelPackage": {
      const p = loan.packages.find((x) => x.id === a.packageId)!;
      p.status = "Cancelled"; p.cancelled = { at, reason: a.reason.trim() };
      log(`Cancelled ${lc(p.kind)} ${p.id}: ${a.reason.trim()}`);
      note = "Package cancelled.";
      break;
    }
    case "orderFeeQuote": {
      const q = smartFeesSandbox.quote(loan, a, at, authorOf(a.as));
      (loan.feeQuotes ??= []).push(q);
      const total = q.lines.filter((x) => x.paidBy === "Borrower").reduce((t, x) => t + x.amount, 0);
      log(`Ordered a SmartFees ${q.kind.toLowerCase()} quote (${q.id}) for ${q.inputs.county} County, ${q.inputs.state}${q.titleProvider ? ` with ${q.titleProvider}` : ""}`);
      note = `SmartFees ${q.kind.toLowerCase()} quote ${q.id}: ${q.lines.length} fees, $${Math.round(total).toLocaleString("en-US")} borrower-paid. Review and apply.`;
      break;
    }
    case "applyFeeQuote": {
      const q = loan.feeQuotes!.find((x) => x.id === a.quoteId)!;
      const changes = a.override ? q.lines.filter((x) => a.names.includes(x.name)).map((x) => ({ name: x.name, from: loan.fees.find((f) => f.name === x.name)?.amount ?? null, to: x.amount })) : [];
      loan.fees = withQuote(loan, q, a.names, `sf-${loan.activity.length}`);
      q.applied = { at, names: [...a.names], by: authorOf(a.as), ...(a.override ? { override: { reason: a.override.reason.trim(), changes } } : {}) };
      if (q.titleProvider && !loan.req.titleCompany) loan.req.titleCompany = q.titleProvider;
      log(`${a.override ? "OVERRIDE after the Loan Estimate: applied" : "Applied"} ${a.names.length} fee${a.names.length > 1 ? "s" : ""} from SmartFees quote ${q.id}${a.override ? ` (${a.override.reason.trim()})` : ""}`);
      note = a.override ? "Fees changed after the Loan Estimate (override). The Fees screen now shows a warning: check tolerance and redisclose or cure." : "Fees updated from SmartFees.";
      break;
    }
    case "saveIncomeCalc": {
      loan.income = { ...structuredClone(a.record), at, by: authorOf(a.as) };
      log(`Ran the income calculator on ${a.record.sources.length} document${a.record.sources.length === 1 ? "" : "s"} (${a.record.loanType})`);
      note = "Income calculated from the redacted documents.";
      break;
    }
    case "updateIncomeCalc": {
      const r = loan.income!;
      if (a.loanType) { r.loanType = a.loanType; r.state.loanType = a.loanType; log(`Income calculator loan type set to ${a.loanType}`); note = `Recalculated under ${a.loanType} rules.`; }
      if (a.notes != null) { r.state.notes = a.notes; note = "Notes saved."; }
      if (a.toggle) { const t = a.toggle; (r.state.jobs[t.job][t.sec] as Record<string, unknown>)[t.key] = t.value; log(`Income: ${t.key === "stabilized" ? "decline has stabilized" : "exception documented"} ${t.value ? "checked" : "unchecked"} (${r.state.jobs[t.job].employer || "employment " + (t.job + 1)}, ${t.sec})`); note = "Recalculated."; }
      break;
    }
    case "chooseAus": {
      loan.ausChoice = a.engine;
      log(`Chose ${ENGINE_NAME[a.engine]} findings for underwriting`);
      note = `${a.engine} findings will go to underwriting.`;
      break;
    }
    case "removeFee": {
      const i = loan.fees.findIndex((x) => x.id === a.id), f = loan.fees[i];
      loan.fees.splice(i, 1);
      log(`Fee removed: ${f.name}`);
      note = "Fee removed.";
      break;
    }
    case "setPricing": {
      (loan.pricing as unknown as Record<string, unknown>)[a.key] = a.value;
      log(`Pricing input changed: ${PRICING_LABEL[a.key]}`);
      note = "Saved. Prices updated.";
      break;
    }
    case "requestLock": {
      const kind = loan.lockExpires ? "extension" : "lock";
      loan.lockRequest = { kind, at };
      log(kind === "lock" ? "Requested a rate lock" : "Requested a lock extension");
      note = kind === "lock" ? "Lock requested. The lock desk will confirm." : "Extension requested. The lock desk will confirm the new date and cost.";
      break;
    }
  }
  return { loan, note };
}

/** Check, then apply. Also returns the record to save. */
export function runAction(l: Loan, a: LoanAction, c: Ctx): Result & { record?: ActionRecord } {
  const err = check(l, a, c);
  if (err) return { ok: false, error: err };
  const at = stamp(c);
  const { loan, note } = apply(l, a, at, c.now.mins);
  return { ok: true, loan, note, record: { loanId: l.id, action: a, at, mins: c.now.mins } };
}

/** Rebuild loans from the base data plus saved actions, in order. Skips any that no longer fit. */
/** Register a new loan from a draft. Returns the record to save, and the new loan. */
export function registerLoan(existing: Loan[], draft: NewLoanDraft, c: Ctx): { ok: true; loan: Loan; record: ActionRecord } | { ok: false; error: string } {
  const p = draftProblems(draft);
  if (p.length) return { ok: false, error: p[0] };
  const id = nextLoanId(existing.map((l) => l.id)), at = stamp(c);
  const record: ActionRecord = { loanId: id, action: { type: "registerLoan", draft, as: undefined }, at, mins: c.now.mins };
  return { ok: true, loan: buildRegisteredLoan(draft, id, at), record };
}

export function replay(base: Loan[], records: ActionRecord[]): Loan[] {
  const byId = new Map(base.map((l) => [l.id, l]));
  const added: string[] = [];
  for (const r of records) {
    if (r.action.type === "registerLoan") {
      if (byId.has(r.loanId)) continue;
      try { byId.set(r.loanId, buildRegisteredLoan(r.action.draft, r.loanId, r.at)); added.unshift(r.loanId); } catch { /* bad record: skip */ }
      continue;
    }
    const l = byId.get(r.loanId);
    if (!l) continue;
    try { byId.set(l.id, apply(l, r.action, r.at, r.mins).loan); } catch { /* stale record: ignore */ }
  }
  return [...added.map((id) => byId.get(id)!), ...base.map((l) => byId.get(l.id)!)];
}

/* ---------- documents ---------- */
function fileError(f: FileMeta): string | null {
  if (!f || !f.fileName || !f.key) return "That file didn't save. Try again.";
  if (!ALLOWED_FILE.test(f.fileName)) return "Upload a PDF, JPG, PNG or TIFF file.";
  if (!(f.size > 0)) return "That file is empty.";
  if (f.size > MAX_FILE_MB * 1024 * 1024) return `That file is over ${MAX_FILE_MB} MB.`;
  return null;
}
/** Uploads recorded before the file manager existed carry only a file name. */
const noFile = (fileName: string): FileMeta => ({ fileName, size: 0, mime: "", key: "" });
const docId = (l: Loan) => `doc-${l.activity.length}-${l.docs.length}`;
const version = (d: LoanDoc | null, f: FileMeta, at: string, as?: Role) => ({ v: d ? d.versions.length + 1 : 1, fileName: f.fileName, size: f.size, mime: f.mime, key: f.key, at, by: authorOf(as) });

function fileIntoDocs(loan: Loan, f: FileMeta, at: string, o: { folder: DocFolder; source: LoanDoc["source"]; condId?: string; name?: string; as?: Role }) {
  loan.docs ??= [];
  const same = o.condId ? matchForCondition(loan, o.condId, f.fileName) : undefined;
  if (same) { same.versions.push(version(same, f, at, o.as)); return; }
  loan.docs.push({ id: docId(loan), name: o.name ?? baseName(f.fileName), folder: o.folder, source: o.source, condId: o.condId, versions: [version(null, f, at, o.as)] });
}
