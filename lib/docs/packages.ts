/**
 * Document packages: who may draw them, TRID timing, and the DocMagic stand-in.
 * The real build calls DocMagic (through Encompass or DocMagic's own API) behind the same `DocVendor` shape;
 * the sandbox stand-in builds a plausible package and never contacts DocMagic.
 */
import { partnerDraws } from "../domain/partner";
import type { DocAuthor, DocPackage, DocPackageKind, Loan, Partner, PkgAudit, PkgDoc } from "../los/types";
import { addDays, deskBiz, fmt, stepBack, stepFwd, toDate, tridBiz, ymd, type ISODate } from "../domain/calendar";
import { S, closedOut } from "../domain/stages";
import { tolerance, writtenList } from "../domain/fees";
import { requiredDocs, signersFor, type DocReq } from "./requirements";

/** "initial disclosures", "redisclosure", "Initial CD", "closing package": for use mid-sentence. */
export const lc = (k: DocPackageKind) => (k === "Initial CD" ? k : k.toLowerCase());
export const KINDS: DocPackageKind[] = ["Initial disclosures", "Redisclosure", "Initial CD", "Closing package"];
export const ESIGN_DAYS = 10; // eSign invitation lifetime (sample lender setting)
export const OPEN = ["Requested", "Drawn", "Sent"] as const;
export const isOpen = (p: DocPackage) => (OPEN as readonly string[]).includes(p.status);
export const latestOf = (l: Loan, k: DocPackageKind) => [...l.packages].reverse().find((p) => p.kind === k && p.status !== "Cancelled");
export const openOf = (l: Loan, k: DocPackageKind) => l.packages.find((p) => p.kind === k && isOpen(p));

/** The partner draws this package itself, or requests it from the lender. The lender (underwriter/desk view) can always draw. */
export function canDraw(l: Loan, partner: Partner, kind: DocPackageKind, as: "broker" | "uw" | undefined): boolean {
  if (as === "uw") return true;
  return partnerDraws(l, partner, kind);
}

/** Received date for TRID: the day the borrowers finished signing, or the presumed receipt 3 business days after sending. */
export function receivedOn(p: DocPackage): { day: Date; presumed: boolean } | null {
  if (!p.sentAt) return null;
  if (p.completedAt) return { day: toDate(p.completedAt.slice(0, 10)), presumed: false };
  return { day: stepFwd(toDate(p.sentAt.slice(0, 10)), 3, tridBiz), presumed: true };
}

export interface TridStep { key: string; label: string; due?: Date; done?: Date; state: "done" | "ok" | "soon" | "late" | "na"; note: string }
/** The TRID calendar for a loan: initial LE, revised LE, initial CD and consummation. */
export function tridTimeline(l: Loan, today: Date): TridStep[] {
  const app = toDate(l.stageEntered[0]), closing = l.closing ? toDate(l.closing) : null;
  const ini = latestOf(l, "Initial disclosures"), rev = [...l.packages].filter((p) => p.kind === "Redisclosure" && p.status !== "Cancelled"), icd = latestOf(l, "Initial CD");
  const leDue = stepFwd(app, 3, deskBiz), leSent = ini?.sentAt ? toDate(ini.sentAt.slice(0, 10)) : null;
  const st = (due: Date | undefined, done: Date | null | undefined): TridStep["state"] => done ? (due && done > due ? "late" : "done") : !due ? "na" : today > due ? "late" : due.getTime() - today.getTime() <= 2 * 86400000 ? "soon" : "ok";
  const steps: TridStep[] = [
    { key: "app", label: "Application received", done: app, state: "done", note: "Day 0 for the Loan Estimate clock." },
    { key: "le", label: "Initial Loan Estimate sent", due: leDue, done: leSent ?? undefined, state: st(leDue, leSent), note: leSent ? `Sent ${fmt(leSent)}.` : l.disclosure !== "Not disclosed" ? "Disclosed outside this screen." : `Due within 3 business days of application, by ${fmt(leDue)}.` },
  ];
  if (l.disclosure !== "Not disclosed" && !leSent) steps[1] = { ...steps[1], state: "done", done: undefined };
  if (closing) {
    const revBy = stepBack(closing, 4, tridBiz), lastRev = rev.at(-1), revRec = lastRev ? receivedOn(lastRev) : null;
    steps.push({ key: "rev", label: "Last day a revised LE can be received", due: revBy, done: revRec?.day, state: revRec ? (revRec.day > revBy ? "late" : "done") : today > revBy ? "na" : "ok",
      note: revRec ? `Revised LE ${revRec.presumed ? "presumed received" : "received"} ${fmt(revRec.day)}.` : today > revBy ? "Past this date, changes go on a corrected CD instead." : `A revised LE must be received by ${fmt(revBy)} (4 business days before closing).` });
    const cdBy = stepBack(closing, 3, tridBiz), cdRec = icd ? receivedOn(icd) : l.cdSent ? { day: stepFwd(toDate(l.cdSent), 3, tridBiz), presumed: true } : null;
    steps.push({ key: "cd", label: "Initial CD received", due: cdBy, done: cdRec?.day, state: cdRec ? (cdRec.day > cdBy ? "late" : "done") : st(cdBy, null), note: cdRec ? `${cdRec.presumed ? "Presumed received" : "Signed"} ${fmt(cdRec.day)}.` : `Must be received by ${fmt(cdBy)}, 3 business days before closing.` });
    steps.push({ key: "close", label: "Consummation (closing)", due: closing, state: l.stage >= S.FUNDED ? "done" : "ok", done: l.stage >= S.FUNDED ? closing : undefined, note: `Scheduled ${fmt(closing)}.` });
  }
  return steps;
}

/** What blocks requesting or drawing a package now ("" = nothing). */
export function blocker(l: Loan, kind: DocPackageKind, today: Date): string {
  if (closedOut(l) || l.stage >= S.FUNDED) return "The loan is closed.";
  if (openOf(l, kind)) return `There's already an open ${lc(kind)} package.`;
  const ini = latestOf(l, "Initial disclosures"), leOut = (ini && ini.status !== "Requested" && ini.status !== "Drawn") || l.disclosure !== "Not disclosed";
  if (kind === "Initial disclosures" && leOut) return "Initial disclosures have already gone out. Use a redisclosure for changes.";
  if (kind !== "Initial disclosures" && !leOut) return "Send the initial disclosures first.";
  if (kind === "Redisclosure" && l.closing && today > stepBack(toDate(l.closing), 4, tridBiz)) return "Too close to closing for a revised LE: it must be received 4 business days before closing. Use the Initial CD or a corrected CD.";
  if (kind === "Initial CD" && !l.closing) return "Set a closing date first.";
  if (kind === "Initial CD" && (latestOf(l, "Initial CD")?.status === "Signed" || l.disclosure === "CD signed")) return "The Initial CD is already signed.";
  if (kind === "Closing package" && l.stage < S.CTC) return "Closing packages are drawn at clear to close.";
  if (kind === "Closing package" && !(latestOf(l, "Initial CD")?.sentAt || l.cdSent)) return "Send the Initial CD first.";
  return "";
}

/* ---------- the DocMagic stand-in ---------- */
function hash(s: string) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
export interface DocVendor { id: string; label: string; draw(l: Loan, kind: DocPackageKind, at: string): { id: string; docs: PkgDoc[]; audit: PkgAudit[] } }

/** Sandbox DocMagic: builds the package from its own "plan". On some loans the plan leaves out a state form,
 *  which is exactly what TPO Layer's requirement check is there to catch. */
export const docMagicSandbox: DocVendor = {
  id: "docmagic-sandbox",
  label: "DocMagic (sandbox stand-in)",
  draw(l, kind, at) {
    const reqs = requiredDocs(l, kind), h = hash(l.id + kind + at);
    const skip = reqs.filter((r) => r.state && kind === "Initial disclosures")[0];
    const docs: PkgDoc[] = reqs.filter((r) => !(skip && r.id === skip.id && h % 3 === 0)).map((r) => ({ reqId: r.id, name: r.name, form: r.form, sign: r.sign }));
    const audit: PkgAudit[] = [{ lv: "pass", text: "Data audit: required loan fields present." }];
    if (kind !== "Closing package") audit.push({ lv: "pass", text: "Fee and APR calculations match the loan file." });
    const t = tolerance(l, writtenList(["Lakeview Title Co.", "Prairie Abstract & Title", "Keystone Escrow & Title"]));
    if ((kind === "Initial CD" || kind === "Closing package") && t.total > 0) audit.push({ lv: "warn", text: `Tolerance cure of $${t.total.toLocaleString("en-US")} will print on the CD as a lender credit.` });
    if (kind === "Closing package" && /Cook|Kane|Peoria|Will/.test(l.urla.property.county) && l.urla.property.state === "IL") audit.push({ lv: "warn", text: "Illinois predatory lending database certificate must be attached before recording." });
    return { id: `DM${String(40000000 + (h % 9999999))}`, docs, audit };
  },
};

/** Required documents that aren't in the package. */
export function missingFrom(l: Loan, p: DocPackage): DocReq[] {
  const have = new Set(p.docs.map((d) => d.reqId));
  return requiredDocs(l, p.kind).filter((r) => !have.has(r.id));
}

/** A new package record after drawing. */
export function drawn(l: Loan, kind: DocPackageKind, at: string, by: DocAuthor, base?: DocPackage, coc?: DocPackage["coc"]): DocPackage {
  const v = docMagicSandbox.draw(l, kind, at);
  return {
    ...(base ?? {}), id: v.id, kind, status: "Drawn", drawnAt: at, drawnBy: by, coc: coc ?? base?.coc,
    docs: v.docs, audit: v.audit, signers: signersFor(l, kind).map((s) => ({ ...s, status: "Waiting" as const })),
  };
}
export const expiresFrom = (sentAt: string): ISODate => ymd(addDays(toDate(sentAt.slice(0, 10)), ESIGN_DAYS));
