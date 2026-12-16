/**
 * Pipeline rules: whose turn it is, Initial CD timing, ICD sign-off, what needs attention,
 * urgency ranking and the saved filters. Pure functions: loan + context in, answers out.
 */
import type { Loan, LenderSettings, Partner } from "../los/types";
import type { PricingConfig } from "../pricing/config";
import {
  type Now, addDays, countBiz, cutLabel, deskBiz, diff, fmt, fmtW, nextOk, plural, prevOk,
  stepBack, stepFwd, toDate, tridBiz,
} from "./calendar";
import { ndSelfSendsICD } from "./partner";
import { S, STAGES, closedOut, isComplete, isND, isNOI, slaOf } from "./stages";

export interface Ctx { now: Now; settings: LenderSettings; partner: Partner; pricing?: PricingConfig }
const today = (c: Ctx) => c.now.day;
const d = (s?: string) => (s ? toDate(s) : null);

/* ---------- aging ---------- */
export type Age = "ok" | "warn" | "late" | "none";
export const daysInStage = (l: Loan, c: Ctx): number | null =>
  isComplete(l) ? null : diff(today(c), toDate(l.stageEntered[l.stage]));
export const ageOf = (days: number | null, sla: number, c: Ctx): Age =>
  days == null || !sla ? "none" : days > sla * c.settings.agingLateMultiple ? "late" : days >= sla ? "warn" : "ok";

/* ---------- conditions ---------- */
export const openConds = (l: Loan) => l.conditions.filter((x) => x.status !== "Cleared");
export const rejectedConds = (l: Loan) => l.conditions.filter((x) => x.status === "Rejected");
export const uploaded = (l: Loan, group?: string) => l.conditions.filter((x) => (!group || x.group === group) && x.status === "Uploaded");
export const needsDocs = (l: Loan, group?: string) =>
  l.conditions.filter((x) => (!group || x.group === group) && (x.status === "Outstanding" || x.status === "Rejected"));

/* ---------- whose turn ---------- */
export type TurnKey = "you" | "lender" | "borrower" | "third" | "done" | "closed";
export interface Turn { key: TurnKey; label: string; detail: string }
const T = (key: TurnKey, label: string, detail: string): Turn => ({ key, label, detail });

export function turn(l: Loan): Turn {
  if (closedOut(l)) return T("closed", "Closed out", `${l.side!.type} ${fmt(d(l.side!.date))}`);
  if (isNOI(l)) return T("you", "Your move", `Send the missing items by ${fmt(d(l.side!.due))}`);
  const nd = isND(l);
  switch (l.stage) {
    case 0: return T("you", "Your move", "Finish the application and send it to the borrower");
    case 1: return T("borrower", "Borrower", "Waiting on the borrower to complete the application");
    case 2: return T("borrower", "Borrower", "Waiting on borrower signatures for initial disclosures");
    case 3: return T("you", "Your move", "Upload the submission package for loan setup");
    case S.SETUP: return T("lender", "Lender", "Lender is setting up the loan");
    case S.UW: return T("lender", "Lender", "Underwriter is reviewing the file");
    case S.AWC: {
      const n = needsDocs(l, "PTD").length, up = uploaded(l, "PTD").length;
      if (up) return T("you", "Your move", `Submit ${plural(up, "uploaded condition")} to underwriting`);
      if (n) return T("you", "Your move", `${plural(n, "condition")} need${n === 1 ? "s" : ""} documents`);
      return T("lender", "Lender", "Underwriter is reviewing the submitted conditions");
    }
    case S.CSU: {
      const rej = l.conditions.filter((x) => x.group === "PTD" && x.status === "Rejected").length;
      const up = uploaded(l, "PTD").length;
      const sub = l.conditions.filter((x) => x.group === "PTD" && (x.status === "Submitted" || x.status === "Under review")).length;
      if (up) return T("you", "Your move", `Submit ${plural(up, "uploaded condition")} to underwriting`);
      if (rej) return T("you", "Your move", `${plural(rej, "condition")} sent back by the underwriter`);
      return T("lender", "Lender", `Underwriter is reviewing ${plural(sub, "submitted condition")}`);
    }
    case S.CTC: return nd ? T("you", "Your move", "Schedule closing and prepare your closing docs") : T("lender", "Lender", "Closing team is drawing docs");
    case S.DOCS: return nd ? T("you", "Your move", "Close the loan with your settlement agent") : T("third", "Title / settlement", "Settlement agent is closing the loan");
    case S.FUNDED: {
      if (!nd) return T("done", "Complete", `Funded ${fmt(d(l.stageEntered[S.FUNDED]))}`);
      const open = l.conditions.filter((x) => x.group !== "PTD" && (x.status === "Outstanding" || x.status === "Rejected")).length;
      const up = uploaded(l, "PTP").length;
      if (open) return T("you", "Your move", `Ship the closed-loan file: ${plural(open, "prior-to-purchase item")} open`);
      if (up) return T("you", "Your move", `Submit ${plural(up, "uploaded item")} for purchase review`);
      return T("lender", "Lender", "Purchase review of your closed-loan file");
    }
    default: return T("done", "Complete", `Purchased ${fmt(d(l.stageEntered[S.PURCHASED]))}`);
  }
}

/* ---------- Initial Closing Disclosure timing ----------
   Works back from closing:
     receive by = 3 TRID business days before closing (e-delivery: received the day it's sent)
     send by    = receive-by, moved back to a disclosure-desk day
     order by   = send-by minus the desk turn time (desk days), by the cutoff time
   A non-delegated partner set up to send its own ICD has no order step, only send-by. */
export type IcdState = "ontrack" | "soon" | "today" | "missed" | "ordered" | "sent";
export type Sev = "ok" | "warn" | "late";
export interface Icd {
  state: IcdState; sev: Sev; pill: string; head: string;
  recBy: Date; sendBy: Date; orderBy: Date | null; selfSend: boolean;
  out?: Date; earliestClosing?: Date;
}
export const cdWaitEnds = (l: Loan) => (l.cdSent ? stepFwd(toDate(l.cdSent), 3, tridBiz) : null);
export const selfSendsICD = (l: Loan, c: Ctx) => isND(l) && ndSelfSendsICD(c.partner);

export function icd(l: Loan, c: Ctx): Icd | null {
  if (!l.closing || l.stage < S.SETUP || l.stage >= S.FUNDED || closedOut(l)) return null;
  const turnDays = c.settings.icdTurnDays, cut = c.settings.icdCutoffMins, now = c.now;
  const selfSend = selfSendsICD(l, c), closing = toDate(l.closing);
  const recBy = stepBack(closing, 3, tridBiz);
  const sendBy = prevOk(recBy, deskBiz);
  const orderBy = selfSend ? null : stepBack(sendBy, turnDays, deskBiz);
  const base = { recBy, sendBy, orderBy, selfSend };

  if (l.cdSent) {
    const w = cdWaitEnds(l)!, bad = w > closing;
    return { ...base, state: "sent", sev: bad ? "late" : "ok", pill: "Sent",
      head: bad ? `ICD sent ${fmt(d(l.cdSent))}, but the waiting period ends ${fmtW(w)}, after closing`
        : `ICD sent ${fmt(d(l.cdSent))}. Waiting period ends ${fmtW(w)}.` };
  }
  if (l.icdOrdered) {
    const od = toDate(l.icdOrdered.day);
    const slot = deskBiz(od) && l.icdOrdered.mins < cut ? od : nextOk(addDays(od, 1), deskBiz);
    const out = stepFwd(slot, turnDays, deskBiz), bad = out > sendBy;
    const earliestClosing = bad ? stepFwd(out, 3, tridBiz) : undefined;
    return { ...base, out, earliestClosing, state: "ordered", sev: bad ? "late" : "ok", pill: "Ordered",
      head: bad ? `ICD ordered ${fmt(od)}. Expected out ${fmtW(out)}, after the ${fmt(sendBy)} send-by date. Earliest closing is ${fmtW(earliestClosing)}.`
        : `ICD ordered ${fmt(od)}. Expected out ${fmtW(out)}.` };
  }
  const key = selfSend ? sendBy : orderBy!, cutoff = selfSend ? 24 * 60 : cut;
  const dd = diff(key, now.day), verb = selfSend ? "Send" : "Order";
  if (dd < 0 || (dd === 0 && now.mins >= cutoff)) {
    const slot = deskBiz(now.day) && now.mins < cutoff ? now.day : nextOk(addDays(now.day, 1), deskBiz);
    const out = selfSend ? slot : stepFwd(slot, turnDays, deskBiz);
    const earliestClosing = stepFwd(out, 3, tridBiz);
    return { ...base, earliestClosing, state: "missed", sev: "late", pill: "Deadline missed",
      head: `${verb} deadline passed (${fmtW(key)}${selfSend ? "" : ", " + cutLabel(cut)}). ${verb}ed now, the earliest closing is ${fmtW(earliestClosing)}.` };
  }
  if (dd === 0) {
    if (selfSend) return { ...base, state: "today", sev: "warn", pill: "Due today", head: "Send the ICD today to keep the closing date." };
    const left = cut - now.mins;
    return { ...base, state: "today", sev: left < 120 ? "late" : "warn", pill: "Due today",
      head: `Order the ICD today by ${cutLabel(cut)}. ${Math.floor(left / 60)}h ${left % 60}m left.` };
  }
  const bd = countBiz(now.day, key, deskBiz);
  if (bd <= 2) return { ...base, state: "soon", sev: "warn", pill: `${verb} soon`,
    head: `${verb} the ICD by ${fmtW(key)}${selfSend ? "" : ", " + cutLabel(cut)}. ${plural(bd, "business day")} left.` };
  return { ...base, state: "ontrack", sev: "ok", pill: "On track", head: `${verb} the ICD by ${fmtW(key)}${selfSend ? "" : ", " + cutLabel(cut)}.` };
}

export const icdNeedsAction = (l: Loan, c: Ctx) => {
  const m = icd(l, c);
  return !!m && (["missed", "today", "soon"].includes(m.state) || (m.state === "ordered" && m.sev === "late"));
};
export function icdRank(l: Loan, c: Ctx): number {
  const m = icd(l, c); if (!m) return 99999;
  const key = m.selfSend ? m.sendBy : m.orderBy!;
  const base = { missed: 0, today: 1, soon: 2, ordered: m.sev === "late" ? 1.5 : 300, ontrack: 3, sent: 400 }[m.state];
  return base * 100 + (m.state === "soon" || m.state === "ontrack" ? diff(key, today(c)) : 0);
}

/* ---------- ICD sign-off checklist ---------- */
export interface CheckItem { key: string; short: string; label: string; ok: boolean; detail: string }
/** Refinances fund the next desk day after the 3-day rescission period; purchases fund at closing. */
export const fundingDate = (l: Loan) => {
  if (!l.closing) return null;
  const cl = toDate(l.closing);
  return l.purpose === "Refinance" ? nextOk(addDays(stepFwd(cl, 3, tridBiz), 1), deskBiz) : cl;
};
export function icdChecklist(l: Loan, c: Ctx): CheckItem[] {
  const q = l.req, fund = fundingDate(l), lock = d(l.lockExpires), refi = l.purpose === "Refinance";
  const uwOk = l.stage >= S.AWC && !q.suspended;
  const lockOk = !!(lock && fund && lock >= fund);
  const titleOk = q.titleStatus === "approved" && c.settings.approvedTitleCompanies.includes(q.titleCompany);
  const missingInv = (Object.keys(q.invoices) as (keyof typeof q.invoices)[]).filter((k) => !q.invoices[k]);
  return [
    { key: "uw", short: "UW approval", label: "Underwriter approval (not suspended)", ok: uwOk,
      detail: q.suspended || (uwOk ? `Approved ${fmtW(d(l.stageEntered[S.AWC]))}.` : `Not approved yet. The loan is in ${STAGES[l.stage].name}.`) },
    { key: "lock", short: "Locked thru funding", label: "Loan is locked through funding", ok: lockOk,
      detail: !lockOk && l.lockRequest ? `${l.lockRequest.kind === "lock" ? "Lock" : "Extension"} requested. Waiting on the lock desk.` : !lock ? "The loan is floating. Lock it through the funding date."
        : lockOk ? `Locked through ${fmtW(lock)}. Funds ${fmtW(fund)}${refi ? " after rescission" : ""}.`
        : `Lock expires ${fmtW(lock)}, before funding on ${fmtW(fund)}${refi ? " (after rescission)" : ""}.` },
    { key: "title", short: "Title co. approved", label: "Title company is approved", ok: titleOk,
      detail: q.titleStatus === "none" ? "No title company selected yet."
        : titleOk ? `${q.titleCompany} is approved.` : `${q.titleCompany} is waiting on lender approval.` },
    { key: "inv", short: "Invoices", label: "All invoices uploaded", ok: !missingInv.length,
      detail: missingInv.length ? `Missing: ${missingInv.join(", ")}.` : "All invoices are uploaded." },
    { key: "taxes", short: "Property taxes", label: "Property tax information", ok: q.taxes,
      detail: q.taxes ? "Tax certificate uploaded." : "Upload the tax certificate or tax information sheet." },
    { key: "hoi", short: "HOI binder", label: "Homeowners insurance binder or quote", ok: q.hoi,
      detail: q.hoi ? "Binder uploaded." : "Upload the homeowners insurance binder or quote." },
  ];
}

/* ---------- what needs attention ---------- */
export type ReasonSev = "late" | "warn" | "accent";
export interface Reason { sev: ReasonSev; text: string }

export function reasons(l: Loan, c: Ctx): Reason[] {
  if (closedOut(l)) return [];
  const out: Reason[] = [], t = turn(l), now = today(c);
  const rej = rejectedConds(l).length;
  if (rej) out.push({ sev: "late", text: `${plural(rej, "condition")} rejected` });

  const m = icd(l, c);
  const missing = m && !m.selfSend && ["today", "soon", "missed"].includes(m.state) ? icdChecklist(l, c).filter((x) => !x.ok).length : 0;
  const missTxt = missing ? ` · ${plural(missing, "sign-off item")} open` : "";
  if (m?.state === "missed") out.push({ sev: "late", text: `ICD ${m.selfSend ? "send" : "order"} deadline missed: closing at risk${missTxt}` });
  if (m?.state === "today") out.push({ sev: m.sev === "late" ? "late" : "warn", text: (m.selfSend ? "Send the ICD today" : `Order the ICD today by ${cutLabel(c.settings.icdCutoffMins)}`) + missTxt });
  if (m?.state === "soon") out.push({ sev: "warn", text: `${m.selfSend ? "Send" : "Order"} the ICD by ${fmt(m.selfSend ? m.sendBy : m.orderBy)}${missTxt}` });
  if (m?.state === "ordered" && m.sev === "late") out.push({ sev: "late", text: "ICD expected out after the send-by date" });

  if (l.stage === S.CSU && t.key === "lender") {
    const owed = needsDocs(l, "PTD").filter((x) => x.status === "Outstanding").length;
    if (owed) out.push({ sev: "accent", text: `${plural(owed, "condition")} still need${owed === 1 ? "s" : ""} documents` });
  }
  if (isNOI(l)) out.push({ sev: "late", text: `Notice of Incomplete: items due ${fmt(d(l.side!.due))}` });
  else if (t.key === "you" && !(rej && t.detail.includes("sent back"))) out.push({ sev: "accent", text: t.detail });

  if (l.lockExpires && l.stage < S.FUNDED) {
    const lock = toDate(l.lockExpires), n = diff(lock, now);
    const req = l.lockRequest ? " · extension requested" : "";
    if (n < 0) out.push({ sev: "late", text: `Lock expired ${plural(-n, "day")} ago${req}` });
    else if (n <= c.settings.lockAlertDays) out.push({ sev: "warn", text: `Lock expires ${n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`}${req}` });
    else if (l.closing && lock < toDate(l.closing)) out.push({ sev: "warn", text: `Lock expires before closing (${fmt(lock)})${req}` });
  }
  const days = daysInStage(l, c);
  if (t.key === "you" && ageOf(days, slaOf(l, l.stage), c) === "late") out.push({ sev: "late", text: `${days} days in ${STAGES[l.stage].name}` });
  return out;
}

const SEV_W: Record<ReasonSev, number> = { late: 3, warn: 2, accent: 1 };
export function urgency(l: Loan, c: Ctx): number {
  const m = icdNeedsAction(l, c) ? icd(l, c) : null;
  return reasons(l, c).reduce((s, x) => s + SEV_W[x.sev] * 10, 0)
    + (m ? (m.sev === "late" ? 40 : 15) : 0)
    + (daysInStage(l, c) ?? 0) / Math.max(1, slaOf(l, l.stage));
}

/* ---------- saved filters ---------- */
export interface Filter { id: string; label: string; test: (l: Loan) => boolean }
export function filters(c: Ctx): Filter[] {
  const live = (l: Loan) => !closedOut(l);
  const now = today(c);
  return [
    { id: "all", label: "All active", test: (l) => !isComplete(l) && live(l) },
    { id: "action", label: "Needs my action", test: (l) => reasons(l, c).length > 0 },
    { id: "lock", label: `Lock expiring in ${c.settings.lockAlertDays} days`, test: (l) => live(l) && !!l.lockExpires && l.stage < S.FUNDED && diff(toDate(l.lockExpires), now) <= c.settings.lockAlertDays },
    { id: "icd", label: "ICD to order or send", test: (l) => icdNeedsAction(l, c) },
    { id: "conds", label: "Conditions open", test: (l) => live(l) && !isComplete(l) && openConds(l).length > 0 },
    { id: "close", label: `Closing in ${c.settings.closeAlertDays} days, no CTC`, test: (l) => live(l) && l.stage < S.CTC && !!l.closing && diff(toDate(l.closing), now) <= c.settings.closeAlertDays },
    { id: "aging", label: "Past stage target", test: (l) => live(l) && ageOf(daysInStage(l, c), slaOf(l, l.stage), c) === "late" },
    { id: "nd", label: "Non-delegated", test: (l) => live(l) && isND(l) && !isComplete(l) },
    { id: "done", label: "Funded or purchased", test: (l) => isComplete(l) },
    { id: "out", label: "Withdrawn, denied, cancelled", test: (l) => closedOut(l) },
  ];
}
