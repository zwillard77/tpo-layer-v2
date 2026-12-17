/**
 * The audit log: every change to every loan, with who, what and when.
 *
 * One entry per change, whether a broker or processor made it in the TPO layer or lender staff made it in
 * Encompass (arriving through sync). Each entry lists the fields that changed, before and after, in plain
 * labels ("1a · Pat Doe, Cell phone"). Entries are only ever added, never edited or deleted.
 * Stored in the TPO store (lib/los/store.ts); permanent once the store moves to the database.
 */
import type { Loan } from "./types";
import type { LoanAction } from "../domain/actions";
import { fieldLabel } from "../domain/urlaSchema";
import { STAGES } from "../domain/stages";

export interface AuditChange { field: string; from: string; to: string }
export interface AuditEntry {
  id: string;
  loanId: string;
  at: number;                                   // ms timestamp
  who: { name: string; role: string; id?: string };
  source: "TPO layer" | "Encompass";
  action: string;                               // what they did, in plain English
  section?: string;                             // the part of the loan, for TPO-layer changes
  changes: AuditChange[];                       // field by field
}

const MAX_CHANGES = 200;
const MAX_VALUE = 120;

/** Plain-English name of a partner action. */
export function describeAction(a: LoanAction): string {
  const names: Partial<Record<LoanAction["type"], string>> = {
    uploadCondition: "Uploaded a document to a condition", submitConditions: "Submitted conditions to underwriting",
    message: "Messaged the underwriter", chat: "Posted in the loan chat", uploadIcdItem: "Uploaded an Initial CD sign-off item", orderIcd: "Ordered the Initial CD",
    setUrla: "Edited the 1003", addUrlaRow: "Added a row to the 1003", removeUrlaRow: "Removed a row from the 1003",
    lockLoan: "Locked the rate", extendLock: "Extended the rate lock", relock: "Relocked the loan", selectRate: "Chose a rate",
    setLoanAmount: "Changed the loan amount", setPricing: "Changed a pricing input", setPricingFact: "Changed a pricing input",
    setFee: "Changed a fee", addFee: "Added a fee", removeFee: "Removed a fee", orderFeeQuote: "Ordered a fee quote", applyFeeQuote: "Applied a fee quote",
    addDoc: "Added a document", renameDoc: "Renamed a document", moveDoc: "Moved a document", reviewDoc: "Reviewed a document",
    describeDoc: "Described a document", commentDoc: "Commented on a document", orderCredit: "Ordered credit", reissueCredit: "Reissued credit",
    runAus: "Ran automated underwriting", chooseAus: "Chose AUS findings", requestPackage: "Requested a DocMagic package", drawPackage: "Drew a DocMagic package",
    addForms: "Added forms to a package", sendPackage: "Sent a package for signature", signerEvent: "Recorded a signer event", cancelPackage: "Cancelled a package",
    saveIncomeCalc: "Saved an income calculation", updateIncomeCalc: "Updated the income calculation", requestLock: "Requested a lock", registerLoan: "Registered the loan",
  };
  return names[a.type] ?? a.type;
}

function leaves(v: unknown, path: string, out: Map<string, string>) {
  if (v === null || v === undefined) return;
  if (typeof v !== "object") { out.set(path, String(v)); return; }
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) leaves(x, path ? `${path}.${k}` : k, out);
}

function label(l: Loan, path: string): string {
  if (path.startsWith("urla.")) return `1003 ${fieldLabel(l, path.slice(5))}`;
  if (path === "stage") return "Loan status";
  if (path === "totalLoan.amount") return "Total loan amount (from Encompass)";
  const chat = path.match(/^chat\.(\d+)\.(\w+)/);
  if (chat) return `Chat message ${+chat[1] + 1}: ${chat[2]}`;
  const cond = path.match(/^conditions\.(\d+)\.(\w+)/);
  if (cond) return `Condition "${l.conditions[+cond[1]]?.text ?? +cond[1] + 1}": ${cond[2]}`;
  return path.replace(/\.(\d+)\./g, (_m, n) => ` ${+n + 1} `).replace(/\./g, " · ");
}
function show(path: string, v: string | undefined, l: Loan): string {
  if (v === undefined) return "";
  if (path === "stage") return STAGES[+v]?.name ?? v;
  if (/ssn|account/i.test(path) && /\d{5,}/.test(v)) return `…${v.replace(/\D/g, "").slice(-4)}`; // never store more than the last 4
  void l;
  return v.length > MAX_VALUE ? v.slice(0, MAX_VALUE) + "…" : v;
}

/** Every field that differs between two versions of a loan (the running activity list is left out: it's a log itself). */
export function describeChanges(before: Loan, after: Loan): AuditChange[] {
  const a = new Map<string, string>(), b = new Map<string, string>();
  const { activity: _x, ...restA } = before; const { activity: _y, ...restB } = after;
  void _x; void _y;
  leaves(restA, "", a); leaves(restB, "", b);
  const paths = [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p) && !/^stageEntered\./.test(p) && p !== "totalLoan.base");
  const out = paths.slice(0, MAX_CHANGES).map((p) => ({ field: label(after, p), from: show(p, a.get(p), before), to: show(p, b.get(p), after) }));
  if (paths.length > MAX_CHANGES) out.push({ field: `…and ${paths.length - MAX_CHANGES} more fields`, from: "", to: "" });
  return out;
}

let seq = 0;
export const auditId = (at: number) => `AUD-${at.toString(36)}-${(++seq).toString(36)}`;
