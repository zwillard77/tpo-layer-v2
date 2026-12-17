"use client";
/**
 * Sandbox write path for the mock LOS.
 *
 * Until there's a real backend (Supabase, then Encompass), partner actions are saved as a list in
 * this browser (localStorage) and replayed over the synthetic loans on every load. Each person
 * testing the preview link sees only their own changes. Uploaded file bytes are kept in this browser
 * (docStore.ts, IndexedDB); the action log records only each file's name, size, type and key, so
 * nothing ever leaves the tester's computer.
 *
 * When the real provider arrives, act() sends the same LoanAction to the server instead.
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { Loan } from "./types";
import { registerLoan, replay, runAction, type ActionRecord, type LoanAction, type Result } from "../domain/actions";
import type { NewLoanDraft } from "./register";
import type { Ctx } from "../domain/pipeline";
import { withEncompassTotal } from "./mockEncompass";

const KEY = "tpo-layer-actions-v1";
const EMPTY: ActionRecord[] = [];

/* A tiny store over localStorage, so React re-renders whenever the saved list changes. */
let cache: { raw: string | null; value: ActionRecord[] } = { raw: null, value: EMPTY };
const listeners = new Set<() => void>();
function read(): ActionRecord[] {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (raw !== cache.raw) {
    let value = EMPTY;
    try { const v = JSON.parse(raw ?? "[]"); if (Array.isArray(v)) value = v; } catch { /* corrupt: start fresh */ }
    cache = { raw, value };
  }
  return cache.value;
}
function write(r: ActionRecord[]) {
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* storage full or blocked */ }
  listeners.forEach((f) => f());
}
function subscribe(f: () => void) {
  listeners.add(f);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) f(); }; // other tabs
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(f); window.removeEventListener("storage", onStorage); };
}

export interface LosSession {
  loans: Loan[];
  changeCount: number;
  act: (loanId: string, action: LoanAction, ctx: Ctx) => Result;
  register: (draft: NewLoanDraft, ctx: Ctx) => Result;
  reset: () => void;
}

export function useMockLosSession(base: Loan[]): LosSession {
  // The server render has no saved changes; the browser fills them in right after loading.
  const records = useSyncExternalStore(subscribe, read, () => EMPTY);
  const loans = useMemo(() => (records.length ? replay(base, records) : base).map(withEncompassTotal), [base, records]);

  const act = useCallback((loanId: string, action: LoanAction, ctx: Ctx): Result => {
    const current = loans.find((l) => l.id === loanId);
    if (!current) return { ok: false, error: "Loan not found." };
    const r = runAction(current, action, ctx);
    if (!r.ok) return r;
    write([...read(), r.record!]);
    return { ok: true, loan: withEncompassTotal(r.loan), note: r.note };
  }, [loans]);

  const register = useCallback((draft: NewLoanDraft, ctx: Ctx): Result => {
    const r = registerLoan(loans, draft, ctx);
    if (!r.ok) return r;
    write([...read(), r.record]);
    return { ok: true, loan: r.loan, note: `Loan ${r.loan.id} registered.` };
  }, [loans]);

  const reset = useCallback(() => write([]), []);

  return { loans, changeCount: records.length, act, register, reset };
}
