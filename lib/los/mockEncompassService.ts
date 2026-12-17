/**
 * A pretend Encompass, held in memory. It never calls ICE or the internet.
 *
 * It plays both sides of two-way sync in tests and the local sandbox:
 *  - "Encompass user" methods (editField, editUrla, setConditionStatus) are what a lender's
 *    processor, underwriter or lock desk would do inside Encompass.
 *  - "API" methods (getRecord, changesSince, updateFromTpo) are what the TPO layer calls.
 * Every change gets a version number and lands in a change feed, like an Encompass webhook.
 * Lender staff can "open" a loan file, which locks it the way Encompass does: while an exclusive lock is
 * held, writes from the TPO layer are refused; a restricted shared lock (Encompass desktop, 26.1+) only
 * refuses adding or removing borrowers. It can also be switched "offline" to act like an outage.
 * Records are always handed out as copies, so nothing changes in the TPO layer unless it syncs.
 *
 * Seeded from synthetic SBX- loans only. Field IDs and their check status: see encompassFields.ts.
 */
import type { CondStatus, Loan } from "./types";
import { FIELD_MAP, fieldById } from "./encompassFields";
import { setPath } from "../domain/urla";
import { chatThread, toLogEntry } from "../domain/chat";
import { estimatedTotal } from "../domain/totalLoan";
import { EncompassFileLocked, EncompassUnavailable, type EncCondition, type EncompassChange, type EncompassSnapshot, type EncompassUpdate, type FileLock } from "./connector/types";

export type EncRecord = EncompassSnapshot;
export type ChangeSource = EncompassChange["source"];
export type ChangeEvent = EncompassChange;
export type TpoUpdate = EncompassUpdate;
export type { EncCondition };

export interface MockEncompassService {
  /* API side (what the TPO layer calls) */
  getRecord(loanId: string): EncRecord | null;
  changesSince(version: number): ChangeEvent[];
  version(): number;
  updateFromTpo(loanId: string, update: TpoUpdate): ChangeEvent | null;
  fileLock(loanId: string): FileLock | null;
  /* Encompass-user side (what lender staff do inside Encompass) */
  openFile(loanId: string, user: { id: string; name: string; type?: string; role?: string }, how?: "exclusive" | "shared-restricted"): void;
  closeFile(loanId: string): void;
  /* test switch */
  setOffline(offline: boolean): void;
  editField(loanId: string, fieldId: string, value: string): ChangeEvent;
  editUrla(loanId: string, path: string, value: string | boolean): ChangeEvent;
  setConditionStatus(loanId: string, condId: string, status: CondStatus, reason?: string): ChangeEvent;
  /** Underwriting issues a new condition sheet (approval / conditions letter). */
  issueConditionSheet(loanId: string): ChangeEvent;
}

const copy = <T>(x: T): T => structuredClone(x);

export function createMockEncompassService(seed: Loan[]): MockEncompassService {
  for (const l of seed) if (!l.id.startsWith("SBX-")) throw new Error(`Mock Encompass only holds synthetic SBX- loans, not ${l.id}`);
  // Encompass calculates the total loan amount (field 2) from the base amount (1109) and the loan's financed fee.
  const finPct = new Map(seed.map((l) => [l.id, l.amount ? (estimatedTotal(l) - l.amount) / l.amount : 0]));
  const calcTotal = (r: { loanId: string; fields: Record<string, string> }) => {
    const base = Number(r.fields["1109"]);
    r.fields["2"] = String(base + Math.round(base * (finPct.get(r.loanId) ?? 0)));
  };
  const store = new Map<string, EncRecord>(seed.map((l) => [l.id, {
    loanId: l.id,
    fields: Object.fromEntries(FIELD_MAP.map((f) => [f.id, f.read(l)])),
    urla: copy(l.urla),
    conditions: l.conditions.map((c) => ({ id: c.id, status: c.status, docs: [...c.docs], reason: c.reason })),
    conversationLog: chatThread(l).map(toLogEntry), // messages already on the sample loans started out in Encompass
    version: 0,
  }]));
  store.forEach(calcTotal);
  const feed: ChangeEvent[] = [];
  const locks = new Map<string, FileLock>();
  let v = 0;
  let offline = false;
  let sheets = 0;
  const up = () => { if (offline) throw new EncompassUnavailable(); };

  const rec = (loanId: string) => {
    const r = store.get(loanId);
    if (!r) throw new Error(`No loan ${loanId} in mock Encompass`);
    return r;
  };
  const log = (r: EncRecord, source: ChangeSource, changed: string[]): ChangeEvent => {
    r.version = ++v;
    const by = source === "Encompass user" ? locks.get(r.loanId)?.userName ?? "Lender staff (mock Encompass)" : undefined;
    const e = { version: v, loanId: r.loanId, source, changed, ...(by ? { by } : {}) };
    feed.push(e);
    return e;
  };

  return {
    getRecord: (id) => { up(); return store.has(id) ? copy(store.get(id)!) : null; },
    changesSince: (since) => { up(); return feed.filter((e) => e.version > since).map(copy); },
    version: () => v,
    fileLock: (id) => { up(); return locks.has(id) ? copy(locks.get(id)!) : null; },

    updateFromTpo(loanId, u) {
      up();
      const r = rec(loanId);
      const lock = locks.get(loanId);
      if (lock?.lockType === "exclusive") throw new EncompassFileLocked(copy(lock));
      if (lock?.restricted && u.urla && u.urla.borrowers.length !== r.urla.borrowers.length) throw new EncompassFileLocked(copy(lock));
      const changed: string[] = [];
      for (const [id, val] of Object.entries(u.fields ?? {})) {
        if (!fieldById(id)) throw new Error(`Unknown Encompass field ${id}`);
        if (id === "2") throw new Error("Field 2 (total loan amount) is calculated by Encompass; TPO Layer must not send it.");
        if (r.fields[id] !== val) { r.fields[id] = val; changed.push(id); }
      }
      if (changed.includes("1109")) { calcTotal(r); changed.push("2"); }
      if (u.urla) { r.urla = copy(u.urla); changed.push("URLA"); }
      const have = new Set((r.conversationLog ??= []).map((e) => e.key));
      const fresh = (u.conversationLog ?? []).filter((e) => !have.has(e.key));
      if (fresh.length) { r.conversationLog.push(...copy(fresh)); changed.push("conversation log"); }
      for (const c of u.conditions ?? []) {
        const i = r.conditions.findIndex((x) => x.id === c.id);
        if (i < 0) throw new Error(`No condition ${c.id} on ${loanId}`);
        r.conditions[i] = copy(c);
        changed.push(`condition ${c.id}`);
      }
      return changed.length ? log(r, "TPO layer", changed) : null;
    },

    openFile(loanId, user, how = "exclusive") {
      rec(loanId);
      locks.set(loanId, { userId: user.id, userName: user.name, userType: user.type ?? "Internal", role: user.role, lockType: how === "exclusive" ? "exclusive" : "shared",
        restricted: how === "shared-restricted" || undefined, since: new Date().toISOString() });
    },
    closeFile(loanId) { locks.delete(loanId); },
    setOffline(o) { offline = o; },

    editField(loanId, fieldId, value) {
      if (!fieldById(fieldId)) throw new Error(`Unknown Encompass field ${fieldId}`);
      const r = rec(loanId);
      r.fields[fieldId] = value;                    // editing "2" directly = a lender overriding the total by hand
      if (fieldId === "1109") calcTotal(r);
      return log(r, "Encompass user", [fieldId]);
    },
    editUrla(loanId, path, value) {
      const r = rec(loanId);
      r.urla = setPath(r.urla, path, value);
      return log(r, "Encompass user", ["URLA"]);
    },
    issueConditionSheet(loanId) {
      const r = rec(loanId);
      r.conditionSheet = { id: `CS-${++sheets}`, issuedAt: new Date().toISOString(), by: locks.get(loanId)?.userName ?? "Underwriter" };
      return log(r, "Encompass user", ["condition sheet"]);
    },
    setConditionStatus(loanId, condId, status, reason) {
      const r = rec(loanId);
      const c = r.conditions.find((x) => x.id === condId);
      if (!c) throw new Error(`No condition ${condId} on ${loanId}`);
      c.status = status;
      c.reason = status === "Rejected" ? reason : undefined;
      return log(r, "Encompass user", [`condition ${condId}`]);
    },
  };
}
