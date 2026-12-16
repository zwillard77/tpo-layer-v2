/**
 * Credit reports: representative score, expiration, and a synthetic credit vendor.
 * Sandbox only: no real bureau or credit vendor is ever called. Scores are generated from the reference number.
 */
import type { Bureau, CreditBorrower, CreditReport, DocAuthor, Loan } from "../los/types";
import { addDays, diff, toDate, ymd, type ISODate } from "./calendar";
import { fullName } from "./urla";

export const BUREAUS: Bureau[] = ["Equifax", "Experian", "TransUnion"];
/** Sample credit reporting agencies (invented names). */
export const VENDORS = ["Tri-State Credit Services", "Meridian Credit Reports", "Keystone Credit Bureau Services"];
export const CREDIT_LIFE_DAYS = 120; // agency rule of thumb: credit documents no more than 4 months old at the note date

export const cleanRef = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const refProblem = (s: string) => { const r = cleanRef(s); return r.length < 6 || r.length > 16 ? "Enter the report's reference number: 6 to 16 letters or digits." : ""; };

/** Middle of three scores; lower of two; the one if only one. */
export function middle(scores: (number | null)[]): number | null {
  const s = scores.filter((x): x is number => x != null).sort((a, b) => a - b);
  return s.length === 3 ? s[1] : s.length ? s[0] : null;
}
/** Representative score: the lowest of the borrowers' middle scores. */
export function repScore(r: CreditReport): number | null {
  const m = r.borrowers.map((b) => middle(BUREAUS.map((k) => b.scores[k]))).filter((x): x is number => x != null);
  return m.length ? Math.min(...m) : null;
}
export const currentReport = (l: Loan): CreditReport | undefined => l.credit[l.credit.length - 1];
export const expiresOn = (r: CreditReport): ISODate => ymd(addDays(toDate(r.pulled), CREDIT_LIFE_DAYS));

export interface CreditStatus { report?: CreditReport; rep: number | null; expires?: ISODate; daysLeft: number; expired: boolean; beforeClosing: boolean; level: "ok" | "soon" | "bad" | "none" }
export function creditStatus(l: Loan, today: Date): CreditStatus {
  const r = currentReport(l);
  if (!r) return { rep: null, daysLeft: 0, expired: false, beforeClosing: false, level: "none" };
  const exp = expiresOn(r), left = diff(toDate(exp), today), expired = left < 0;
  const beforeClosing = !!l.closing && exp < l.closing && l.stage < 10;
  return { report: r, rep: repScore(r), expires: exp, daysLeft: left, expired, beforeClosing, level: expired || beforeClosing ? "bad" : left <= 30 ? "soon" : "ok" };
}

/* ---------- the synthetic vendor ---------- */
function hash(s: string) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed: string) { let a = hash(seed); return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clamp = (n: number) => Math.max(300, Math.min(850, Math.round(n)));

/** Three bureau scores whose middle is exactly `mid`. */
function trio(g: () => number, mid: number): Record<Bureau, number> {
  const lo = mid - 1 - Math.floor(g() * 18), hi = mid + 1 + Math.floor(g() * 18), order = [lo, mid, hi].sort(() => g() - 0.5);
  return { Equifax: clamp(order[0]), Experian: clamp(order[1]), TransUnion: clamp(order[2]) };
}
const names = (l: Loan) => l.urla.borrowers.map((b, i) => fullName(b) || `Borrower ${i + 1}`);

/** Report details for a set of middle scores (first borrower's is the representative one). */
function build(l: Loan, g: () => number, mids: number[], base: Omit<CreditReport, "borrowers" | "inquiries90" | "utilization" | "lates12" | "publicRecords" | "tradelines">): CreditReport {
  const borrowers: CreditBorrower[] = names(l).map((name, i) => ({ name, scores: trio(g, mids[i] ?? mids[0] + 10) }));
  return { ...base, borrowers, inquiries90: Math.floor(g() * 3.4), utilization: 4 + Math.floor(g() * 44), lates12: g() < 0.06 ? 1 : 0, publicRecords: 0, tradelines: 6 + Math.floor(g() * 22) };
}

/** The original report on a sample loan, with a representative score equal to the loan's score. */
export function sampleReport(l: Loan, pulled: ISODate, vendor: string): CreditReport {
  const g = rng(l.id + "credit"), id = `CR${String(10000000 + (hash(l.id) % 89999999))}`;
  const mids = names(l).map((_, i) => (i === 0 ? l.fico : l.fico + 4 + Math.floor(g() * 40)));
  return build(l, g, mids, { id, vendor, kind: "Original", pulled, at: `${pulled}T09:30:00`, by: "Lender" });
}

/** A reissue: the vendor returns the report the broker already pulled. Its pull date is the original one. */
export function reissueFrom(l: Loan, vendor: string, ref: string, at: string, by: DocAuthor): CreditReport {
  const id = cleanRef(ref), g = rng(vendor + id);
  const pulled = ymd(addDays(toDate(at.slice(0, 10)), -Math.floor(g() * 40)));
  const base = 640 + Math.floor(g() * 170);
  return build(l, g, names(l).map((_, i) => base + (i ? 3 + Math.floor(g() * 30) : 0)), { id, vendor, kind: "Reissue", pulled, at, by });
}
/** A new tri-merge pull today: scores move a little from the current report. */
export function newPull(l: Loan, vendor: string, at: string, by: DocAuthor): CreditReport {
  const g = rng(l.id + at + "pull"), prev = currentReport(l);
  const mids = names(l).map((_, i) => { const b = prev?.borrowers[i]; const m = b ? middle(BUREAUS.map((k) => b.scores[k])) : null; return (m ?? (l.fico || 700)) + Math.round(g() * 16 - 9); });
  return build(l, g, mids, { id: `CR${String(10000000 + (hash(l.id + at) % 89999999))}`, vendor, kind: "New pull", pulled: at.slice(0, 10), at, by });
}
