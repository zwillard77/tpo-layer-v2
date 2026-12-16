/**
 * Section-level editing inside the TPO layer.
 *
 * A loan is split into sections (each 1003 section, Conditions, Pricing and lock, Fees, ...). To change a
 * section, a person must hold it. Two people can work on the same loan at once as long as they are in
 * different sections: a broker on 1003 Section 2 (assets) while a processor uploads conditions.
 *
 * A hold ends when its holder leaves the section, or after a stretch of no activity (so a closed laptop
 * doesn't block everyone). This is the TPO layer's own bookkeeping; it never touches Encompass's file lock.
 * Pure functions: claims in, answer out. The store keeps the list.
 */
import type { LoanAction } from "./actions";
import { URLA_SCHEMA, type SectionId } from "./urlaSchema";

export type EditSection =
  | `1003:${SectionId}`
  | "Conditions" | "Documents" | "Credit" | "AUS" | "Doc packages" | "Fees" | "Pricing and lock"
  | "Income calculator" | "Initial CD" | "Chat";

export interface Editor { id: string; name: string; role: string } // role e.g. "Broker", "Processor", "Loan officer"
export interface SectionClaim { loanId: string; section: EditSection; by: Editor; since: number; lastActive: number } // ms timestamps

export const DEFAULT_IDLE_MINS = 15;

export function sectionLabel(s: EditSection): string {
  if (s.startsWith("1003:")) return `1003 · ${URLA_SCHEMA.find((x) => x.id === s.slice(5))?.label ?? s.slice(5)}`;
  return s;
}

/* ---------- which section a 1003 field path belongs to ---------- */
const norm = (p: string) => p.split(".").map((x) => (/^\d+$/.test(x) ? "#" : x)).join(".");
const URLA_PREFIXES: { prefix: string; section: SectionId }[] = (() => {
  const out: { prefix: string; section: SectionId }[] = [];
  for (const s of URLA_SCHEMA) for (const g of s.groups) {
    const base = norm((g.base ?? "").replace("{b}", "0"));
    const at = (k: string) => (base ? `${base}.${k}` : k);
    if (g.dna) out.push({ prefix: at(g.dna.k), section: s.id });
    g.fields?.forEach((f) => out.push({ prefix: at(f.k), section: s.id }));
    if (g.list) out.push({ prefix: at(g.list.k), section: s.id });
  }
  return out.sort((a, b) => b.prefix.length - a.prefix.length); // longest match first
})();

/** The 1003 section a field or list path belongs to ("borrowers.0.jobs.1.base" -> "s1b"). */
export function urlaSectionOf(path: string): SectionId {
  const p = norm(path);
  if (p === "borrowers") return "s1a"; // adding or removing a borrower
  const hit = URLA_PREFIXES.find((x) => p === x.prefix || p.startsWith(x.prefix + "."));
  return hit?.section ?? "cont";
}

/** The section a partner action changes. */
export function sectionOfAction(a: LoanAction): EditSection {
  switch (a.type) {
    case "setUrla": return `1003:${urlaSectionOf(a.path)}`;
    case "addUrlaRow": case "removeUrlaRow": return `1003:${urlaSectionOf(a.list)}`;
    case "uploadCondition": case "submitConditions": return "Conditions";
    case "message": case "chat": return "Chat";
    case "addDoc": case "renameDoc": case "moveDoc": case "reviewDoc": case "describeDoc": case "commentDoc": return "Documents";
    case "reissueCredit": case "orderCredit": return "Credit";
    case "runAus": case "chooseAus": return "AUS";
    case "requestPackage": case "drawPackage": case "addForms": case "sendPackage": case "signerEvent": case "cancelPackage": return "Doc packages";
    case "orderFeeQuote": case "applyFeeQuote": case "setFee": case "addFee": case "removeFee": return "Fees";
    case "setPricingFact": case "requestLock": case "selectRate": case "lockLoan": case "extendLock": case "relock": case "setLoanAmount": case "setPricing": return "Pricing and lock";
    case "saveIncomeCalc": case "updateIncomeCalc": return "Income calculator";
    case "uploadIcdItem": case "orderIcd": return "Initial CD";
    case "registerLoan": return "1003:s1a";
  }
}

/** Conversations (loan chat, condition messages) aren't edits to the loan file: no section hold, and open during an underwriter lockout. */
export const isConversation = (a: LoanAction) => a.type === "chat" || a.type === "message";

/* ---------- holding a section ---------- */
const live = (c: SectionClaim, now: number, idleMins: number) => now - c.lastActive < idleMins * 60_000;
export const activeClaims = (claims: SectionClaim[], now: number, idleMins = DEFAULT_IDLE_MINS) => claims.filter((c) => live(c, now, idleMins));
export const holderOf = (claims: SectionClaim[], loanId: string, section: EditSection, now: number, idleMins = DEFAULT_IDLE_MINS) =>
  activeClaims(claims, now, idleMins).find((c) => c.loanId === loanId && c.section === section);

export type ClaimResult = { ok: true; claims: SectionClaim[] } | { ok: false; heldBy: SectionClaim; message: string };

/** Take (or keep) a section. Refused while someone else is active in it. Also refreshes the holder's activity time. */
export function claimSection(claims: SectionClaim[], loanId: string, section: EditSection, by: Editor, now: number, idleMins = DEFAULT_IDLE_MINS): ClaimResult {
  const held = holderOf(claims, loanId, section, now, idleMins);
  if (held && held.by.id !== by.id) {
    const mins = Math.max(1, Math.round((now - held.since) / 60_000));
    return { ok: false, heldBy: held, message: `${held.by.name} (${held.by.role}) is working in ${sectionLabel(section)} (for ${mins} min). You can view it, and edit any other section.` };
  }
  const rest = activeClaims(claims, now, idleMins).filter((c) => !(c.loanId === loanId && c.section === section));
  return { ok: true, claims: [...rest, { loanId, section, by, since: held?.since ?? now, lastActive: now }] };
}

/** Leave a section. Only the holder can do this. */
export const releaseSection = (claims: SectionClaim[], loanId: string, section: EditSection, byId: string) =>
  claims.filter((c) => !(c.loanId === loanId && c.section === section && c.by.id === byId));
