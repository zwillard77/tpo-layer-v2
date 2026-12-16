"use client";
/**
 * The lender's pricing settings, kept in this browser for the sandbox (like the loan changes).
 * In production these live in the lender's database and every partner sees the same sheet.
 */
import { useCallback, useSyncExternalStore } from "react";
import { defaultConfig, normalize, type PricingConfig } from "./config";

const KEY = "tpo-layer-pricing-v1";
const listeners = new Set<() => void>();
let cache: { raw: string | null; day: string; value: PricingConfig } | null = null;
const serverCache = new Map<string, PricingConfig>();

function read(today: Date): PricingConfig {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* blocked */ }
  const day = today.toDateString();
  if (!cache || cache.raw !== raw || cache.day !== day) {
    let parsed: unknown = null;
    try { parsed = raw ? JSON.parse(raw) : null; } catch { /* corrupt: use defaults */ }
    cache = { raw, day, value: normalize(parsed, today) };
  }
  return cache.value;
}
function subscribe(f: () => void) {
  listeners.add(f);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) f(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(f); window.removeEventListener("storage", onStorage); };
}
function write(c: PricingConfig | null) {
  try { if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY); } catch { /* full or blocked */ }
  listeners.forEach((f) => f());
}

export function usePricingConfig(today: Date) {
  const key = today.toDateString();
  const config = useSyncExternalStore(subscribe, () => read(today), () => {
    if (!serverCache.has(key)) serverCache.set(key, defaultConfig(today));
    return serverCache.get(key)!;
  });
  const update = useCallback((fn: (c: PricingConfig) => PricingConfig) => write(fn(read(today))), [today]);
  const reset = useCallback(() => write(null), []);
  return { config, update, reset };
}
