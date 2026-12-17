/**
 * Which Encompass field holds each TPO-layer value, for two-way sync.
 *
 * Each field records whether ICE's documentation confirms it (checked 2026-12-17, docs/encompass-verification.md).
 * checks/encompass-verification.test.ts keeps that record honest.
 * The sandbox only ever talks to the mock service (mockEncompassService.ts), so a wrong ID can't
 * touch a real loan; the real adapter must re-check each one before it goes live.
 */
import type { Loan, Urla } from "./types";
import { STAGES } from "../domain/stages";

/**
 * Who owns a field when it changes on both sides before they sync. The TPO layer is the system of record,
 * but some values are the lender's call (loan status, lock expiration from the lock desk), so Encompass wins
 * those. Partner-entered data (1003, loan terms the broker priced) belongs to the TPO layer.
 * This table is a starting point for Zach to review.
 */
export type FieldOwner = "TPO layer" | "Encompass";
export const URLA_OWNER: FieldOwner = "TPO layer";

export interface FieldCheck {
  status: "confirmed" | "changed" | "open"; // confirmed = ICE's docs say so; changed = docs show a better way; open = needs a sandbox or a decision
  source?: string;                           // the ICE document that says so (its file or page name; the full link is in docs/encompass-verification.md)
  note?: string;
}

export interface FieldMapEntry {
  id: string;         // Encompass field ID (see check)
  check: FieldCheck;
  label: string;      // plain-English name, used in the activity log
  owner: FieldOwner;
  /** "fromEncompass": Encompass calculates it; TPO Layer reads it and never sends it. Default: both ways. */
  direction?: "fromEncompass";
  read: (l: Loan) => string;
  write: (l: Loan, value: string, today: string) => Loan;
}

const optional = (v: string) => (v ? v : undefined);

export const FIELD_MAP: FieldMapEntry[] = [
  { id: "1109", label: "Loan amount", owner: "TPO layer",
    check: { status: "confirmed", source: "RelNotesBanker-142.pdf", note: "Base / Borrower Requested Loan Amount. Two-way." }, read: (l) => String(l.amount), write: (l, v) => ({ ...l, amount: Number(v) }) },
  {
    // Encompass calculates this (base + financed MIP/funding fee/guarantee fee). Read-only here (Zach, 2026-12-17).
    id: "2", label: "Total loan amount", owner: "Encompass", direction: "fromEncompass",
    check: { status: "confirmed", source: "ICJPMCAdd.pdf", note: "Note Amount / Total Loan Amount. Calculated by Encompass; never sent." },
    read: (l) => (l.totalLoan ? String(l.totalLoan.amount) : ""), write: (l) => l, // applied by the sync with its base amount, see sync.ts
  },
  { id: "3", label: "Note rate", owner: "TPO layer",
    check: { status: "confirmed", source: "RelNotes-ECS-Sept182014.pdf" }, read: (l) => String(l.rate), write: (l, v) => ({ ...l, rate: Number(v) }) },
  { id: "763", label: "Estimated closing date", owner: "TPO layer",
    check: { status: "confirmed", source: "RelNotesBanker-14204.pdf", note: "Estimated Closing Date. The broker's scheduled closing syncs here (Zach, 2026-12-17); the actual Closing Date (748) is Encompass's." }, read: (l) => l.closing ?? "", write: (l, v) => ({ ...l, closing: optional(v) }) },
  { id: "762", label: "Lock expiration date", owner: "Encompass",
    check: { status: "confirmed", source: "RelNotesBroker-151.pdf" }, read: (l) => l.lockExpires ?? "", write: (l, v) => ({ ...l, lockExpires: optional(v) }) },
  {
    // Encompass milestones map onto the TPO stages in lib/domain/stages.ts.
    id: "Log.MS.CurrentMilestone", label: "Loan status", owner: "Encompass",
    check: { status: "changed", source: "get-all-milestones",
      note: "Not a documented field. The real connector reads the Milestones API, and milestone names are set per lender, so the milestone → stage mapping must be a lender setting." }, read: (l) => STAGES[l.stage].name,
    write: (l, v, today) => {
      const stage = STAGES.findIndex((s) => s.name === v);
      if (stage < 0 || stage === l.stage) return l;
      const stageEntered = [...l.stageEntered.slice(0, stage)];
      while (stageEntered.length < stage) stageEntered.push(today);
      stageEntered[stage] = today;
      return { ...l, stage, stageEntered };
    },
  },
];

export const fieldById = (id: string) => FIELD_MAP.find((f) => f.id === id);

/** Every 1003 value as "path = value" (e.g. "borrowers.0.current.zip"), to list what changed between two versions. */
export function urlaLeaves(u: Urla): Map<string, string | boolean> {
  const out = new Map<string, string | boolean>();
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string" || typeof v === "boolean") out.set(path, v);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
  };
  walk(u, "");
  return out;
}

/** The 1003 paths whose values differ between two versions (added or removed rows count as changes). */
export function urlaChanges(a: Urla, b: Urla): string[] {
  const x = urlaLeaves(a), y = urlaLeaves(b);
  const keys = new Set([...x.keys(), ...y.keys()]);
  return [...keys].filter((k) => x.get(k) !== y.get(k));
}
