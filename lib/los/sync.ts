/**
 * Two-way sync between the TPO layer (system of record) and Encompass (PRODUCT RULES 3 and 6).
 *
 * How a partner change flows:
 *  0. Underwriter lockout (product rule 8): from the moment an underwriter opens (claims) the file in Encompass,
 *     NOTHING can be changed in the TPO layer; changes are refused, not queued. It opens back up only when the
 *     underwriter has exited the file AND a new condition sheet has been issued since they claimed it.
 *     Any other Encompass user's lock only makes changes wait (step 4).
 *  1. The person must hold the section they're changing (section-level editing, lib/domain/sections.ts).
 *  2. The change is checked by the normal business rules (lib/domain/actions.ts) and written to the TPO store first.
 *  3. It is sent to Encompass through the connector, the only door to Encompass.
 *  4. If Encompass refuses because the loan file is locked, or is down, the change waits in the store with a clear
 *     status ("Waiting to sync – file in use", with who has it when Encompass tells us) and is retried automatically
 *     on a growing schedule. It is never reported as synced until Encompass accepts it. Past a set time, it's an alert.
 *  5. The TPO layer never releases or forces an Encompass lock. It waits.
 *
 * How an Encompass change flows: pull() reads Encompass's change feed and merges each changed loan into the store,
 * comparing the store, the last agreed values (baseline) and Encompass. If the same field changed on both sides,
 * the field's owner wins (encompassFields.ts) and the conflict is logged for review.
 *
 * Chat messages (condition messages included) are copied to the loan's Encompass conversation log, one way.
 * Every change, from either side, is written to the audit log (who, what, when, field by field).
 *
 * Condition rule: an upload is not a submission. A condition goes to Encompass only once the partner presses Submit,
 * and a pull never wipes out an upload that is waiting to be submitted.
 */
import type { Condition, Loan, LosClient } from "./types";
import { FIELD_MAP, URLA_OWNER, urlaChanges, urlaLeaves } from "./encompassFields";
import { EncompassFileLocked, EncompassUnavailable, type EncCondition, type EncompassConnector, type EncompassUpdate } from "./connector/types";
import { baselineOf, type Baseline, type LoanRecord, type TpoStore } from "./store";
import { runAction, type LoanAction, type Result } from "../domain/actions";
import type { Ctx } from "../domain/pipeline";
import { claimSection, releaseSection, activeClaims, isConversation, sectionOfAction, type EditSection, type Editor, type SectionClaim } from "../domain/sections";
import { awaitingConditionSheetMessage, isUnderwriterLock, syncBadge, underwriterLockoutMessage, type FileLock, type SyncBadge, type SyncState } from "../domain/syncStatus";
import { getPath, setPath } from "../domain/urla";
import { auditId, describeAction, describeChanges } from "./audit";
import { chatThread, toLogEntry } from "../domain/chat";

export interface SyncSettings {
  retryMins: number[];    // wait before each retry; the last value repeats
  alertAfterMins: number; // a change still unsynced after this long raises an alert
  idleMins: number;       // a section hold ends after this long with no activity
}
export const DEFAULT_SYNC_SETTINGS: SyncSettings = { retryMins: [1, 2, 5, 10, 15], alertAfterMins: 30, idleMins: 15 };

export interface SyncClock { now(): number } // ms since epoch
export interface SyncAlert { loanId: string; borrower: string; minutesWaiting: number; badge: SyncBadge }
export type ActResult = (Result & { sync?: SyncState; section?: EditSection; lockedOut?: boolean });

export interface SyncEngine extends LosClient {
  /** Run a partner action as `editor`: section check, business rules, save, then send to Encompass. */
  act(loanId: string, action: LoanAction, ctx: Ctx, editor: Editor): Promise<ActResult>;
  /** Take a section before editing it (act() also does this). */
  claim(loanId: string, section: EditSection, editor: Editor): ReturnType<typeof claimSection>;
  release(loanId: string, section: EditSection, editor: Editor): void;
  /** Who is working in which section of a loan right now. */
  holders(loanId: string): SectionClaim[];
  /** Copy Encompass-side changes into the TPO store. Returns the loans that changed. */
  pull(): Promise<string[]>;
  /** Send waiting changes whose retry time has come. */
  flush(): Promise<void>;
  /** What a timer runs every minute: pull, then retry what's due. This is the automatic retry. */
  tick(): Promise<void>;
  syncState(loanId: string): SyncState | undefined;
  /** If an underwriter has the file in Encompass: the message to show, and every change is refused. Otherwise null. */
  lockout(loanId: string): string | null;
  /** Every change to a loan (or all loans), oldest first. */
  audit(loanId?: string): ReturnType<TpoStore["audit"]>;
  badge(loanId: string): SyncBadge | undefined;
  alerts(): SyncAlert[];
}

const copy = <T>(x: T): T => structuredClone(x);
const dayOf = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(ms);
const toEnc = (c: Condition): EncCondition => ({ id: c.id, status: c.status, docs: [...c.docs], reason: c.reason });
const keepPendingUpload = (local: Condition | undefined, enc: EncCondition) =>
  local?.status === "Uploaded" && (enc.status === "Outstanding" || enc.status === "Rejected");

/** What the TPO layer has that Encompass doesn't yet. */
export function pendingUpdate(loan: Loan, base: Baseline): EncompassUpdate | null {
  // Fields Encompass calculates (total loan amount) are never sent.
  const fields = Object.fromEntries(FIELD_MAP.filter((f) => f.direction !== "fromEncompass" && f.read(loan) !== base.fields[f.id]).map((f) => [f.id, f.read(loan)]));
  const urla = urlaChanges(base.urla, loan.urla).length ? loan.urla : undefined;
  const conditions = loan.conditions
    .filter((c) => c.status === "Submitted" && (base.conditions[c.id]?.status !== "Submitted" || base.conditions[c.id]?.docs !== c.docs.length))
    .map(toEnc);
  const sent = new Set(base.chatSent ?? []);
  const conversationLog = chatThread(loan).filter((m) => !sent.has(m.key)).map(toLogEntry); // chat → Encompass conversation log
  return Object.keys(fields).length || urla || conditions.length || conversationLog.length ? { fields, urla, conditions, conversationLog } : null;
}

/** Encompass's total loan amount (field 2) and the base amount (1109) it was calculated for. */
function takeTotal(loan: Loan, snap: { fields: Record<string, string> }): { loan: Loan; amountChanged: boolean } {
  const amt = snap.fields["2"], base = snap.fields["1109"];
  if (!amt || !base) return { loan, amountChanged: false };
  const t = { amount: Number(amt), base: Number(base) };
  if (loan.totalLoan?.amount === t.amount && loan.totalLoan?.base === t.base) return { loan, amountChanged: false };
  return { loan: { ...loan, totalLoan: t }, amountChanged: loan.totalLoan?.amount !== t.amount };
}

export function createSyncEngine(o: { store: TpoStore; connector: EncompassConnector; clock: SyncClock; settings?: Partial<SyncSettings> }): SyncEngine {
  const { store, connector, clock } = o;
  const st: SyncSettings = { ...DEFAULT_SYNC_SETTINGS, ...o.settings };
  const waitMs = (attempts: number) => st.retryMins[Math.min(attempts - 1, st.retryMins.length - 1)] * 60_000;

  async function send(loanId: string, force = false): Promise<void> {
    const rec = store.get(loanId);
    if (!rec || rec.sync.kind === "synced" || rec.sync.kind === "refused") return;
    const now = clock.now();
    if (!force && "nextTry" in rec.sync && rec.sync.nextTry > now) return; // not time yet
    const update = pendingUpdate(rec.loan, rec.baseline);
    const since = rec.sync.since;
    if (!update) { store.put(loanId, { ...rec, sync: { kind: "synced", at: now } }); return; }
    try {
      const { version } = await connector.pushUpdate(loanId, update);
      // Read back what Encompass calculated from our change (total loan amount): it doesn't announce changes we caused.
      const loan = await readBackTotal(loanId, rec.loan);
      store.put(loanId, { ...rec, loan, baseline: baselineOf(loan, version), sync: { kind: "synced", at: clock.now() } });
    } catch (e) {
      const attempts = ("attempts" in rec.sync ? rec.sync.attempts : 0) + 1;
      let sync: SyncState;
      if (e instanceof EncompassFileLocked) {
        let lock = e.lock;
        if (!lock?.userName && connector.supportsLockInfo) lock = (await connector.getFileLock(loanId).catch(() => null)) ?? lock;
        sync = { kind: "file-in-use", since, lock, attempts, nextTry: now + waitMs(attempts) };
      } else if (e instanceof EncompassUnavailable) {
        sync = { kind: "encompass-down", since, attempts, nextTry: now + waitMs(attempts) };
      } else {
        sync = { kind: "refused", since, error: e instanceof Error ? e.message : String(e) };
      }
      store.put(loanId, { ...rec, sync, ...(sync.kind === "file-in-use" ? { encLock: sync.lock } : {}) });
    }
  }

  /** Take Encompass's current total loan amount for a loan, with activity and audit if it changed. Encompass not answering: keep ours. */
  async function readBackTotal(loanId: string, loan: Loan): Promise<Loan> {
    const snap = await connector.getLoan(loanId).catch(() => null);
    if (!snap) return loan;
    const t = takeTotal(loan, snap);
    if (!t.amountChanged) return t.loan;
    const now = clock.now(), text = `Encompass calculated the total loan amount: $${t.loan.totalLoan!.amount.toLocaleString("en-US")}`;
    const next = { ...t.loan, activity: [...t.loan.activity, { at: new Date(now).toISOString(), text }] };
    store.addAudit({ id: auditId(now), loanId, at: now, who: { name: "Encompass (calculated)", role: "Lender system" }, source: "Encompass",
      action: "Encompass recalculated the total loan amount", changes: describeChanges(loan, next) });
    return next;
  }

  /** Mark a loan as having changes Encompass doesn't have yet, keeping the original wait start. */
  const markPending = (rec: LoanRecord): LoanRecord =>
    rec.sync.kind === "synced" ? { ...rec, sync: { kind: "sending", since: clock.now() } } : rec;

  function merge(rec: LoanRecord, snap: Awaited<ReturnType<EncompassConnector["getLoan"]>> & object): { rec: LoanRecord; changed: string[] } {
    const base = rec.baseline, now = clock.now();
    let loan = rec.loan;
    const changed: string[] = [];
    const conflict = (field: string, tpoValue: string, encompassValue: string, kept: "TPO layer" | "Encompass") =>
      store.addConflict({ loanId: loan.id, field, tpoValue, encompassValue, kept, at: now });

    for (const f of FIELD_MAP) {
      if (f.direction === "fromEncompass") continue;                // handled below
      const enc = snap.fields[f.id], was = base.fields[f.id], local = f.read(loan);
      if (enc === undefined || enc === was) continue;           // Encompass didn't change it
      if (local === was || local === enc) { loan = f.write(loan, enc, dayOf(now)); changed.push(f.label); continue; }
      conflict(f.label, local, enc, f.owner);                    // both changed it
      if (f.owner === "Encompass") { loan = f.write(loan, enc, dayOf(now)); changed.push(f.label); }
    }

    const t = takeTotal(loan, snap);
    if (t.amountChanged) changed.push("Total loan amount");
    loan = t.loan;

    const encUrla = urlaChanges(base.urla, snap.urla);
    if (encUrla.length) {
      if (!urlaChanges(base.urla, loan.urla).length) { loan = { ...loan, urla: copy(snap.urla) }; changed.push("1003"); }
      else {
        const mine = new Set(urlaChanges(base.urla, loan.urla)), theirs = urlaLeaves(snap.urla);
        let u = loan.urla;
        for (const path of encUrla) {
          const v = theirs.get(path);
          if (mine.has(path) && getPath(u, path) !== v) { conflict(`1003 ${path}`, String(getPath(u, path) ?? "(removed)"), String(v ?? "(removed)"), URLA_OWNER); continue; }
          if (v !== undefined && getPath(u, path) !== undefined && typeof getPath(u, path) === typeof v) u = setPath(u, path, v);
          else conflict(`1003 ${path}`, "(rows changed here too)", String(v ?? "(removed)"), URLA_OWNER);
        }
        if (u !== loan.urla) { loan = { ...loan, urla: u }; changed.push("1003"); }
      }
    }

    const conditions = loan.conditions.map((c) => {
      const e = snap.conditions.find((x) => x.id === c.id), was = base.conditions[c.id];
      if (!e || (was && was.status === e.status && was.reason === e.reason)) return c; // Encompass didn't change it
      if (keepPendingUpload(c, e) || (c.status === e.status && c.reason === e.reason)) return c;
      changed.push(`condition "${c.text}" (${e.status})`);
      return { ...c, status: e.status, reason: e.reason, updated: dayOf(now) };
    });
    const sheet = sheetOf(snap);
    if (rec.conditionSheetId !== undefined && sheet !== rec.conditionSheetId) changed.push("New condition sheet issued");
    if (changed.length) loan = { ...loan, conditions, activity: [...loan.activity, { at: new Date(now).toISOString(), text: `Updated from Encompass: ${changed.join(", ")}` }] };

    const baseline: Baseline = { version: snap.version, fields: { ...snap.fields }, urla: copy(snap.urla),
      conditions: Object.fromEntries(snap.conditions.map((c) => [c.id, { status: c.status, reason: c.reason, docs: c.docs.length }])),
      chatSent: (snap.conversationLog ?? []).map((e) => e.key) };
    const uwHold = rec.uwHold && !isUnderwriterLock(rec.encLock) && sheet !== rec.uwHold.sheetAtClaim ? undefined : rec.uwHold;
    let next: LoanRecord = { ...rec, loan, baseline, conditionSheetId: sheet, uwHold };
    if (pendingUpdate(loan, baseline)) next = markPending(next);  // TPO-owned winners and waiting changes go back out
    else if (rec.sync.kind === "sending") next = { ...next, sync: { kind: "synced", at: now } };
    return { rec: next, changed };
  }

  const sheetOf = (snap: { conditionSheet?: { id: string } } | null | undefined) => snap?.conditionSheet?.id ?? "none";

  /**
   * Ask Encompass who has the file and what the latest condition sheet is (read-only), and update the underwriter hold.
   * If Encompass doesn't answer, everything stays as last known, so a lockout never lifts by accident.
   */
  async function refreshLock(loanId: string): Promise<void> {
    const rec = store.get(loanId);
    if (!rec) return;
    let lock: FileLock | null;
    try { lock = await connector.getFileLock(loanId); }
    catch (e) { if (e instanceof EncompassUnavailable) return; throw e; }
    let { uwHold, conditionSheetId } = rec;
    try {
      if (isUnderwriterLock(lock) && !uwHold) {
        if (conditionSheetId === undefined) conditionSheetId = sheetOf(await connector.getLoan(loanId));
        uwHold = { since: clock.now(), by: lock!.userName, sheetAtClaim: conditionSheetId };
      }
      if (uwHold && !isUnderwriterLock(lock)) {
        conditionSheetId = sheetOf(await connector.getLoan(loanId));
        if (conditionSheetId !== uwHold.sheetAtClaim) uwHold = undefined; // exited AND a new condition sheet: open back up
      }
    } catch (e) { if (!(e instanceof EncompassUnavailable)) throw e; }
    store.put(loanId, { ...store.get(loanId)!, encLock: lock, uwHold, conditionSheetId });
  }

  function lockoutOf(rec: LoanRecord | undefined): string | null {
    if (!rec) return null;
    if (isUnderwriterLock(rec.encLock)) return underwriterLockoutMessage(rec.encLock!);
    if (rec.uwHold) return awaitingConditionSheetMessage(rec.uwHold.by);
    return null;
  }

  const engine: SyncEngine = {
    async listLoans() { return store.ids().map((id) => store.get(id)!.loan); },
    async getLoan(id) { return store.get(id)?.loan ?? null; },

    claim(loanId, section, editor) {
      const r = claimSection(store.claims(), loanId, section, editor, clock.now(), st.idleMins);
      if (r.ok) store.setClaims(r.claims);
      return r;
    },
    release(loanId, section, editor) { store.setClaims(releaseSection(store.claims(), loanId, section, editor.id)); },
    holders: (loanId) => activeClaims(store.claims(), clock.now(), st.idleMins).filter((c) => c.loanId === loanId),

    async act(loanId, action, ctx, editor) {
      const section = sectionOfAction(action);
      // Chat and condition messages are conversation, not changes to the loan file (Zach, 2026-12-16):
      // they stay open during an underwriter lockout and never need a section hold.
      if (!isConversation(action)) {
        await refreshLock(loanId);
        const locked = lockoutOf(store.get(loanId));
        if (locked) return { ok: false, error: locked, section, lockedOut: true };
        const held = engine.claim(loanId, section, editor);
        if (!held.ok) return { ok: false, error: held.message, section };
      }
      const rec = store.get(loanId);
      if (!rec) return { ok: false, error: `No loan ${loanId}`, section };
      const res = runAction(rec.loan, action, ctx);
      if (!res.ok) return { ...res, section };
      store.put(loanId, markPending({ ...rec, loan: res.loan }));        // saved in the TPO layer first
      store.addAudit({ id: auditId(clock.now()), loanId, at: clock.now(), who: { name: editor.name, role: editor.role, id: editor.id },
        source: "TPO layer", action: describeAction(action), section, changes: describeChanges(rec.loan, res.loan) });
      if (store.get(loanId)!.sync.kind === "sending") await send(loanId); // waiting loans retry on their schedule
      return { ...res, section, sync: store.get(loanId)!.sync };
    },

    async pull() {
      const { changes, cursor } = await connector.changesSince(store.cursor());
      store.setCursor(cursor);
      const fromEncompass = changes.filter((c) => c.source === "Encompass user");
      const ids = [...new Set(fromEncompass.map((c) => c.loanId))];
      const updated: string[] = [];
      for (const id of ids) {
        const rec = store.get(id), snap = await connector.getLoan(id);
        if (!rec || !snap) continue; // a loan the TPO layer doesn't have (registering from Encompass is a later feature)
        const m = merge(rec, snap);
        store.put(id, m.rec);
        if (m.changed.length) {
          updated.push(id);
          const names = [...new Set(fromEncompass.filter((c) => c.loanId === id).map((c) => c.by).filter(Boolean))].join(", ") || "Encompass user";
          store.addAudit({ id: auditId(clock.now()), loanId: id, at: clock.now(), who: { name: names, role: "Lender (in Encompass)" },
            source: "Encompass", action: `Changed in Encompass: ${m.changed.join(", ")}`, changes: describeChanges(rec.loan, m.rec.loan) });
        }
        const k = m.rec.sync.kind;
        if (k === "sending" || k === "encompass-down") await send(id, true); // Encompass just answered, so it's back
      }
      return updated;
    },

    async flush() { for (const id of store.ids()) await send(id); },
    lockout: (id) => lockoutOf(store.get(id)),
    async tick() {
      let reachable = true;
      try { await engine.pull(); } catch (e) { if (!(e instanceof EncompassUnavailable)) throw e; reachable = false; }
      if (reachable) for (const id of store.ids()) {
        const r = store.get(id)!;
        if (r.encLock || r.uwHold || r.sync.kind === "file-in-use") await refreshLock(id); // notice releases and new condition sheets
        if (r.sync.kind === "encompass-down") await send(id, true);
      }
      await engine.flush();
      // Backup: any total still calculated for an old base amount gets read again (e.g. if the read-back failed).
      if (reachable) for (const id of store.ids()) {
        const r = store.get(id)!;
        if (r.sync.kind === "synced" && r.loan.totalLoan?.base !== r.loan.amount) store.put(id, { ...r, loan: await readBackTotal(id, r.loan) });
      }
    },

    syncState: (id) => store.get(id)?.sync,
    audit: (id) => store.audit(id),
    badge: (id) => { const s = store.get(id)?.sync; return s && syncBadge(s, clock.now(), st.alertAfterMins); },
    alerts() {
      const now = clock.now();
      return store.ids().map((id) => store.get(id)!).filter((r) => r.sync.kind !== "synced" && now - r.sync.since >= st.alertAfterMins * 60_000)
        .map((r) => ({ loanId: r.loan.id, borrower: r.loan.borrower, minutesWaiting: Math.floor((now - (r.sync as { since: number }).since) / 60_000), badge: syncBadge(r.sync, now, st.alertAfterMins) }));
    },
  };
  return engine;
}
