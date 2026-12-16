/**
 * Loan file documents: folders, where an upload goes, and lookups. Pure functions.
 * Folders follow an Encompass eFolder style: by document type, not by condition.
 */
import type { DocAuthor, DocFolder, DocVersion, Loan, LoanDoc } from "../los/types";

export const FOLDERS: DocFolder[] = [
  "Application", "Disclosures", "Credit", "Underwriting", "Income and employment", "Assets", "Appraisal and property",
  "Title and closing", "Insurance", "Invoices", "Conditions: other", "Other",
];

export const MAX_FILE_MB = 25;
export const ALLOWED_DOC = /\.(pdf|jpe?g|png|tiff?)$/i;
export const PREVIEWABLE = (mime: string, fileName: string) => /pdf|png|jpe?g/i.test(mime) || /\.(pdf|png|jpe?g)$/i.test(fileName);

/** Keyword rules, checked in order. Used for condition text and for file names dropped straight into the file manager. */
const RULES: [RegExp, DocFolder][] = [
  [/\baus\b|findings|\bdu\b|\blpa\b|approval|clear to close|underwrit/i, "Underwriting"],
  [/invoice|fee sheet/i, "Invoices"],
  [/insurance|hoi\b|binder|declarations page|mortgagee/i, "Insurance"],
  [/appraisal|1004|valuation|survey|property tax|tax cert|tax bill|pest/i, "Appraisal and property"],
  [/title|vesting|deed|wire instruction|settlement|closing disclosure|\bcd\b|note endorsed|collateral|mortgage\b|deed of trust/i, "Title and closing"],
  [/pay ?stub|w-?2|voe|verification of employment|employment|4506|tax return|1040|1099|k-1|income|offer letter|award letter/i, "Income and employment"],
  [/bank|statement|asset|gift|401k|retirement|brokerage|earnest|emd/i, "Assets"],
  [/credit|inquir|explanation|\bloe\b/i, "Credit"],
  [/loan estimate|\ble\b|disclosure|intent to proceed|esign|e-consent/i, "Disclosures"],
  [/1003|urla|application/i, "Application"],
];

export function guessFolder(text: string, fallback: DocFolder = "Other"): DocFolder {
  for (const [re, f] of RULES) if (re.test(text)) return f;
  return fallback;
}
export const folderForCondition = (conditionText: string) => guessFolder(conditionText, "Conditions: other");

export const current = (d: LoanDoc): DocVersion => d.versions[d.versions.length - 1];
export const baseName = (fileName: string) => fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[_]+/g, " ").trim() || fileName;

export function folderCounts(l: Loan): Record<DocFolder, number> {
  const out = Object.fromEntries(FOLDERS.map((f) => [f, 0])) as Record<DocFolder, number>;
  for (const d of l.docs) out[d.folder]++;
  return out;
}

/** Docs, newest upload first. */
export function sortedDocs(docs: LoanDoc[]): LoanDoc[] {
  return [...docs].sort((a, b) => current(b).at.localeCompare(current(a).at) || a.name.localeCompare(b.name));
}

/** When a file is uploaded for a condition: a re-upload of the same file name becomes a new version of that document. */
export function matchForCondition(l: Loan, condId: string, fileName: string): LoanDoc | undefined {
  return l.docs.find((d) => d.condId === condId && d.versions.some((v) => v.fileName.toLowerCase() === fileName.toLowerCase()));
}

export const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} bytes`);

/* ---------- roles, review status, new-document flags ---------- */
/** Sandbox roles: the broker/processor (the partner portal) and the lender's underwriter. */
export type Role = "broker" | "uw";
export const ROLE_LABEL: Record<Role, string> = { broker: "Broker", uw: "Lender underwriter" };
export const authorOf = (r?: Role): DocAuthor => (r === "uw" ? "Underwriter" : "Broker");
const sideOf = (a: DocAuthor): Role => (a === "Underwriter" || a === "Lender" ? "uw" : "broker");
export const authorLabel = (a: DocAuthor) => (a === "You" ? "Broker" : a);

export type ReviewStatus = "Awaiting review" | "Cleared" | "Rejected" | "Not for review";
/** The underwriter's decision applies to the version reviewed; a newer upload goes back to "Awaiting review". */
export function reviewStatus(d: LoanDoc): ReviewStatus {
  if (d.review && d.review.v === current(d).v) return d.review.status;
  return sideOf(current(d).by) === "broker" ? "Awaiting review" : "Not for review";
}

/**
 * The latest thing the other side did to a document: uploaded a version, cleared or rejected it, or commented.
 * Returns null if the other side hasn't touched it.
 */
export function otherSideLatest(role: Role, d: LoanDoc): { at: string; what: string; n: number } | null {
  const ev: { at: string; what: string }[] = [];
  for (const v of d.versions) if (sideOf(v.by) !== role) ev.push({ at: v.at, what: `v${v.v}` });
  for (const c of d.comments ?? []) if (sideOf(c.by) !== role) ev.push({ at: c.at, what: "Comment" });
  if (d.review && role === "broker") ev.push({ at: d.review.at, what: d.review.status === "Cleared" ? "Cleared" : "Rejected" }); // last: wins a tie
  const last = ev.reduce<{ at: string; what: string } | null>((a, e) => (!a || e.at >= a.at ? e : a), null);
  return last && { ...last, n: ev.length }; // n: any new event changes the key, even within the same minute
}
/** Key remembering that you've seen the other side's latest activity on a document. */
export const seenKey = (role: Role, loanId: string, d: LoanDoc) => { const e = otherSideLatest(role, d); return `${loanId}/${d.id}/${e ? `${e.at}${e.what}#${e.n}` : "none"}`; };
/** New to you: the other side uploaded, reviewed or commented since you last opened it. */
export const isNewFor = (role: Role, loanId: string, d: LoanDoc, seen: ReadonlySet<string>) => !!otherSideLatest(role, d) && !seen.has(seenKey(role, loanId, d));
/** Why it's flagged: "New upload", "Rejected", "Cleared" or "New comment". */
export const newWhy = (role: Role, d: LoanDoc) => { const e = otherSideLatest(role, d); return !e ? "" : e.what.startsWith("v") ? (e.what === "v1" ? "New" : "New version") : e.what === "Comment" ? "New comment" : e.what; };
export const newCount = (role: Role, l: Loan, seen: ReadonlySet<string>) => l.docs.filter((d) => isNewFor(role, l.id, d, seen)).length;
