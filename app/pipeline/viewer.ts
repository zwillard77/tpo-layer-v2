"use client";
/**
 * Sandbox viewer state kept in this browser: which role you're viewing as, and which documents you've opened
 * (per role, so the underwriter and the broker each get their own "New" flags). Real logins replace the role switch later.
 */
import { useSyncExternalStore } from "react";
import type { Role } from "@/lib/domain/docs";

const ROLE_KEY = "tpo-layer-role-v1", SEEN_KEY = "tpo-layer-seen-v1";
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  const onStorage = (e: StorageEvent) => { if (e.key === ROLE_KEY || e.key === SEEN_KEY) { cache = null; f(); } };
  window.addEventListener("storage", onStorage);
  return () => { subs.delete(f); window.removeEventListener("storage", onStorage); };
};

interface State { role: Role; seen: Record<Role, Set<string>> }
const EMPTY: State = { role: "broker", seen: { broker: new Set(), uw: new Set() } };
let cache: State | null = null;
function read(): State {
  if (cache) return cache;
  try {
    const role = localStorage.getItem(ROLE_KEY) === "uw" ? "uw" : "broker";
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || "{}") as Partial<Record<Role, string[]>>;
    cache = { role, seen: { broker: new Set(raw.broker ?? []), uw: new Set(raw.uw ?? []) } };
  } catch { cache = EMPTY; }
  return cache;
}
function write(s: State) {
  cache = s;
  try {
    localStorage.setItem(ROLE_KEY, s.role);
    localStorage.setItem(SEEN_KEY, JSON.stringify({ broker: [...s.seen.broker].slice(-3000), uw: [...s.seen.uw].slice(-3000) }));
  } catch { /* storage full or blocked: flags just won't persist */ }
  emit();
}

export function useViewer() {
  const s = useSyncExternalStore(subscribe, read, () => EMPTY);
  return {
    role: s.role,
    seen: s.seen[s.role] as ReadonlySet<string>,
    setRole: (role: Role) => write({ ...s, role }),
    markSeen: (keys: string[]) => {
      const mine = s.seen[s.role], add = keys.filter((k) => !mine.has(k));
      if (add.length) write({ ...s, seen: { ...s.seen, [s.role]: new Set([...mine, ...add]) } });
    },
    resetSeen: () => write({ ...s, seen: { broker: new Set(), uw: new Set() } }),
  };
}
