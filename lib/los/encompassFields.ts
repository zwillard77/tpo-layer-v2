/**
 * Which Encompass field holds each TPO-layer value, for two-way sync.
 *
 * Every Encompass field ID here is UNVERIFIED until checked against official ICE docs.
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

export interface FieldMapEntry {
  id: string;         // Encompass field ID (UNVERIFIED)
  label: string;      // plain-English name, used in the activity log
  owner: FieldOwner;
  read: (l: Loan) => string;
  write: (l: Loan, value: string, today: string) => Loan;
}

const optional = (v: string) => (v ? v : undefined);

export const FIELD_MAP: FieldMapEntry[] = [
  { id: "1109", label: "Loan amount", owner: "TPO layer", read: (l) => String(l.amount), write: (l, v) => ({ ...l, amount: Number(v) }) },
  { id: "3", label: "Note rate", owner: "TPO layer", read: (l) => String(l.rate), write: (l, v) => ({ ...l, rate: Number(v) }) },
  { id: "748", label: "Closing date", owner: "TPO layer", read: (l) => l.closing ?? "", write: (l, v) => ({ ...l, closing: optional(v) }) },
  { id: "762", label: "Lock expiration date", owner: "Encompass", read: (l) => l.lockExpires ?? "", write: (l, v) => ({ ...l, lockExpires: optional(v) }) },
  {
    // Encompass milestones map onto the TPO stages in lib/domain/stages.ts.
    id: "Log.MS.CurrentMilestone", label: "Loan status", owner: "Encompass", read: (l) => STAGES[l.stage].name,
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
