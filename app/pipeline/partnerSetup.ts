"use client";
/**
 * Partner setup (lender setting): what the partner company may do itself, by channel.
 * Sandbox: kept in this browser for the one sample partner; the real build stores it per partner company.
 */
import { useMemo, useSyncExternalStore } from "react";
import type { Channel, ChannelPerms, DocPackageKind, FeeQuoteAccess, Partner } from "@/lib/los/types";
import { rulesApplied } from "@/lib/domain/partner";

const KEY = "tpo-layer-partner-v2";
type Over = Partial<Record<Channel, { draws?: Partial<Record<DocPackageKind, boolean>>; feeQuotes?: FeeQuoteAccess }>>;
const subs = new Set<() => void>();
let cache: { raw: string | null; val: Over } | null = null;
const read = (): Over => {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (!cache || cache.raw !== raw) { let val: Over = {}; try { val = raw ? JSON.parse(raw) : {}; } catch { val = {}; } cache = { raw, val }; }
  return cache.val;
};
const EMPTY: Over = {};
const save = (o: Over) => { try { if (Object.keys(o).length) localStorage.setItem(KEY, JSON.stringify(o)); else localStorage.removeItem(KEY); } catch { /* ignore */ } subs.forEach((f) => f()); };

export function usePartner(base: Partner) {
  const over = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, read, () => EMPTY);
  const partner = useMemo<Partner>(() => {
    const ch = (c: Channel): ChannelPerms => rulesApplied({ draws: { ...base.perms[c].draws, ...over[c]?.draws }, feeQuotes: over[c]?.feeQuotes ?? base.perms[c].feeQuotes }, c);
    return { ...base, perms: { Wholesale: ch("Wholesale"), "Non-Delegated": ch("Non-Delegated") } };
  }, [base, over]);
  return {
    partner,
    changed: Object.keys(over).length > 0,
    setDraw(c: Channel, kind: DocPackageKind, on: boolean) { const o = read(); save({ ...o, [c]: { ...o[c], draws: { ...o[c]?.draws, [kind]: on } } }); },
    setFeeQuotes(c: Channel, v: FeeQuoteAccess) { const o = read(); save({ ...o, [c]: { ...o[c], feeQuotes: v } }); },
    reset() { save({}); },
  };
}
