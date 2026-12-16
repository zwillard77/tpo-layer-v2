/**
 * The TPO layer's own store: the SYSTEM OF RECORD for every loan (see docs/data-model.md).
 *
 * Every change is written here first, so nothing a broker or processor does is lost if Encompass is
 * locked or down. Alongside each loan the store keeps:
 *  - baseline: the last values both sides agreed on (what Encompass had at the last successful sync).
 *    Comparing the loan, the baseline and Encompass tells us who changed what, so sync can merge.
 *  - sync: whether Encompass has every change yet, and if not, why and when we try again.
 * Plus the section holds (who is editing which part of a loan), a log of conflicts for review, and the audit log
 * (every change to every loan: who, what, when; add-only).
 *
 * Today this is in memory. Supabase comes later behind the same TpoStore interface.
 */
import type { CondStatus, Loan, Urla } from "./types";
import { FIELD_MAP } from "./encompassFields";
import { chatThread } from "../domain/chat";
import type { SectionClaim } from "../domain/sections";
import type { FileLock, SyncState } from "../domain/syncStatus";
import type { AuditEntry } from "./audit";

export interface Baseline {
  version: number;                                   // Encompass's version of the loan at the last sync
  fields: Record<string, string>;                    // Encompass field ID -> value
  urla: Urla;
  conditions: Record<string, { status: CondStatus; reason?: string; docs: number }>;
  chatSent: string[];                                // chat messages already copied to the Encompass conversation log
}
export interface LoanRecord {
  loan: Loan; baseline: Baseline; sync: SyncState;
  encLock?: FileLock | null;   // last known Encompass file lock (null = none), so an underwriter lockout holds even if Encompass stops answering
  conditionSheetId?: string;   // latest underwriting condition sheet seen in Encompass ("none" = never issued)
  /** Set when an underwriter claims the file. Cleared only when they've exited AND a newer condition sheet exists (product rule 8). */
  uwHold?: { since: number; by?: string; sheetAtClaim: string };
}

/** A field changed on both sides before they synced. The owning side's value is kept; this log is for review. */
export interface Conflict {
  loanId: string; field: string; tpoValue: string; encompassValue: string;
  kept: "TPO layer" | "Encompass"; at: number;
}

export interface TpoStore {
  ids(): string[];
  get(loanId: string): LoanRecord | undefined;
  put(loanId: string, rec: LoanRecord): void;
  cursor(): number;                                  // position in Encompass's change feed
  setCursor(c: number): void;
  claims(): SectionClaim[];
  setClaims(c: SectionClaim[]): void;
  conflicts(): Conflict[];
  addConflict(c: Conflict): void;
  /** Audit log: add-only. There is deliberately no way to edit or delete an entry. */
  addAudit(e: AuditEntry): void;
  audit(loanId?: string): AuditEntry[];
}

const copy = <T>(x: T): T => structuredClone(x);

/** The baseline that matches a loan exactly (used when a sync succeeds, and to start). */
export function baselineOf(l: Loan, version: number): Baseline {
  return {
    version,
    fields: Object.fromEntries(FIELD_MAP.map((f) => [f.id, f.read(l)])),
    urla: copy(l.urla),
    conditions: Object.fromEntries(l.conditions.map((c) => [c.id, { status: c.status, reason: c.reason, docs: c.docs.length }])),
    chatSent: chatThread(l).map((m) => m.key),
  };
}

/** In-memory store. Seed loans are assumed already in step with Encompass (version 0). */
export function createMemoryStore(seed: Loan[], now = 0): TpoStore {
  const recs = new Map<string, LoanRecord>(seed.map((l) => [l.id, { loan: copy(l), baseline: baselineOf(l, 0), sync: { kind: "synced", at: now } }]));
  let cursor = 0;
  let claims: SectionClaim[] = [];
  const conflicts: Conflict[] = [];
  const auditLog: AuditEntry[] = [];
  return {
    ids: () => [...recs.keys()],
    get: (id) => (recs.has(id) ? copy(recs.get(id)!) : undefined),
    put: (id, r) => { recs.set(id, copy(r)); },
    cursor: () => cursor,
    setCursor: (c) => { cursor = c; },
    claims: () => copy(claims),
    setClaims: (c) => { claims = copy(c); },
    conflicts: () => copy(conflicts),
    addConflict: (c) => { conflicts.push(copy(c)); },
    addAudit: (e) => { auditLog.push(Object.freeze(copy(e))); },
    audit: (id) => copy(id ? auditLog.filter((e) => e.loanId === id) : auditLog),
  };
}
