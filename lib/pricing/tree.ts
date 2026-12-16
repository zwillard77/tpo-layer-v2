/**
 * The product tree: All products → investor → loan type → product.
 *
 * Lender pricing settings (price adjusters, eligibility rules, caps and comp, investor grids, custom adjusters)
 * can be set at any level. A setting flows down to every product below it until a lower level changes it:
 * the setting nearest the product wins. Settings kept by key (channel, lock period, state) inherit key by key.
 * Custom adjusters add up down the tree; a lower level can change an inherited one's amount or turn it off.
 *
 * Pure functions: config + node in, answer out.
 */
import { PRODUCTS, type Occupancy, type Product, type ProductType, type PropType, type Purpose } from "./products";
import type { Txn } from "./basis";

export type Channel = "Wholesale" | "Non-Delegated";
export interface Grid { cols: number[]; rows: number[]; grid: (number | null)[][] } // cols = max LTV %, rows = min score
export interface GridSet extends Grid { co: number; second: number; invest: number; over15?: number; over2?: number }
export interface AmtTier { to: number; v: number }

/* ---------- custom adjusters ---------- */
export type NumField = "fico" | "ltv" | "cltv" | "amount" | "dti" | "units" | "lockDays";
export type ListField = "occupancy" | "propType" | "purpose" | "state" | "txn" | "channel";
export type Op = "<" | "<=" | ">" | ">=";
export type Cond = { f: NumField; op: Op; n: number } | { f: ListField; in: string[] };
export interface CustomAdj { id: string; name: string; v: number; when: Cond[] }

export const NUM_FIELDS: Record<NumField, string> = { fico: "Credit score", ltv: "LTV %", cltv: "CLTV %", amount: "Loan amount", dti: "DTI %", units: "Units", lockDays: "Lock days" };
export const LIST_FIELDS: Record<ListField, string> = { occupancy: "Occupancy", propType: "Property type", purpose: "Loan purpose", state: "Property state", txn: "Transaction type", channel: "Channel" };

/** The facts a custom adjuster can test. */
export interface CondFacts {
  fico: number; ltv: number; cltv: number; amount: number; dti: number | null; units: number; lockDays: number;
  occupancy: Occupancy; propType: PropType; purpose: Purpose; state: string; txn: Txn; channel: Channel;
}
export function condMatches(c: Cond, x: CondFacts): boolean {
  if ("in" in c) return c.in.includes(String(x[c.f]));
  const v = x[c.f]; if (v == null) return false;
  return c.op === "<" ? v < c.n : c.op === "<=" ? v <= c.n : c.op === ">" ? v > c.n : v >= c.n;
}
export const customMatches = (a: CustomAdj, x: CondFacts) => a.when.every((c) => condMatches(c, x));
const fmtN = (f: NumField, n: number) => (f === "amount" ? "$" + n.toLocaleString("en-US") : f === "ltv" || f === "cltv" || f === "dti" ? `${n}%` : String(n));
export const condText = (c: Cond) => ("in" in c ? `${LIST_FIELDS[c.f]} is ${c.in.join(" or ")}` : `${NUM_FIELDS[c.f]} ${c.op === "<=" ? "≤" : c.op === ">=" ? "≥" : c.op} ${fmtN(c.f, c.n)}`);
export const whenText = (a: { when: Cond[] }) => (a.when.length ? a.when.map(condText).join(" and ") : "Every loan");

/* ---------- settings ---------- */
export interface NodeSettings {
  priceAdj?: number;                                  // price adjustment at this level (points)
  channelAdj?: Partial<Record<Channel, number>>;
  lockAdj?: Partial<Record<string, number>>;          // by lock days
  amt?: AmtTier[];                                    // loan amount adjusters (upper bounds)
  state?: Partial<Record<string, number>>;
  escrow?: number;
  reno?: number;
  construction?: number;
  ficoTiers?: [number, number][];                     // FHA / VA / USDA credit score adjusters
  fhaHB?: number;
  grid?: GridSet;                                     // Jumbo / Non-QM investor grid
  offered?: Partial<Record<Channel, boolean>>;
  minFico?: number; maxDti?: number; maxLtv?: number; // lender overlays
  cap?: Partial<Record<Channel, number>>;
  lpcPct?: number; lpcMax?: number;                   // lender-paid broker comp
  custom?: CustomAdj[];                               // custom adjusters added at this level
  customOv?: Record<string, { v?: number; off?: boolean }>; // changes to inherited custom adjusters
}
export type Tree = Record<string, NodeSettings>;
export type ScalarKey = "priceAdj" | "amt" | "escrow" | "reno" | "construction" | "ficoTiers" | "fhaHB" | "grid" | "minFico" | "maxDti" | "maxLtv" | "lpcPct" | "lpcMax";
export type MapKey = "channelAdj" | "lockAdj" | "state" | "offered" | "cap";
export const SCALARS: ScalarKey[] = ["priceAdj", "amt", "escrow", "reno", "construction", "ficoTiers", "fhaHB", "grid", "minFico", "maxDti", "maxLtv", "lpcPct", "lpcMax"];
export const MAPS: MapKey[] = ["channelAdj", "lockAdj", "state", "offered", "cap"];
export const SETTING_LABEL: Record<ScalarKey | MapKey, string> = {
  priceAdj: "Price adjustment", amt: "Loan amount adjusters", escrow: "Escrow waiver", reno: "Renovation loan", construction: "Construction-to-permanent",
  ficoTiers: "Credit score adjusters", fhaHB: "FHA high-balance", grid: "Investor grid", minFico: "Minimum credit score", maxDti: "Maximum DTI", maxLtv: "Maximum LTV",
  lpcPct: "Lender-paid comp %", lpcMax: "Lender-paid comp maximum", channelAdj: "Channel adjustment", lockAdj: "Lock period adjustment", state: "Property state adjuster",
  offered: "Offered", cap: "Maximum price (cap)",
};

/* ---------- the tree ---------- */
export interface TreeNode { id: string; name: string; level: "all" | "investor" | "type" | "product"; parent: string | null; product?: Product; type?: ProductType }
const INVESTORS: { id: string; name: string; types: ProductType[] }[] = [
  { id: "inv:agency", name: "Fannie Mae / Freddie Mac", types: ["Conventional"] },
  { id: "inv:ginnie", name: "Ginnie Mae", types: ["FHA", "VA", "USDA-RD"] },
  { id: "inv:jumbo", name: "Private investor (Jumbo)", types: ["Jumbo"] },
  { id: "inv:nqm", name: "Non-QM investor", types: ["Non-QM"] },
];
const TYPE_NAME: Record<ProductType, string> = { Conventional: "Conventional", FHA: "FHA", VA: "VA", "USDA-RD": "USDA", Jumbo: "Jumbo", "Non-QM": "Non-QM" };
export const ROOT = "all";
export const NODES: TreeNode[] = [{ id: ROOT, name: "All products", level: "all", parent: null }];
for (const inv of INVESTORS) {
  NODES.push({ id: inv.id, name: inv.name, level: "investor", parent: ROOT });
  for (const t of inv.types) {
    NODES.push({ id: `type:${t}`, name: TYPE_NAME[t], level: "type", parent: inv.id, type: t });
    for (const p of PRODUCTS.filter((x) => x.type === t)) NODES.push({ id: `prod:${p.id}`, name: p.name, level: "product", parent: `type:${t}`, product: p, type: t });
  }
}
export const nodeById = (id: string) => NODES.find((n) => n.id === id);
export const childrenOf = (id: string) => NODES.filter((n) => n.parent === id);
/** Root → node, inclusive. */
export function pathTo(id: string): TreeNode[] {
  const out: TreeNode[] = []; let n = nodeById(id);
  while (n) { out.unshift(n); n = n.parent ? nodeById(n.parent) : undefined; }
  return out;
}
export const productNode = (pid: string) => `prod:${pid}`;
/** Products at or below a node. */
export function productsUnder(id: string): Product[] {
  const n = nodeById(id); if (!n) return [];
  if (n.product) return [n.product];
  return childrenOf(id).flatMap((c) => productsUnder(c.id));
}
/** Nodes below this one (not including it). */
export function descendants(id: string): TreeNode[] { return childrenOf(id).flatMap((c) => [c, ...descendants(c.id)]); }

/* ---------- resolving settings ---------- */
export interface Resolved {
  priceAdj: number; channelAdj: Partial<Record<Channel, number>>; lockAdj: Partial<Record<string, number>>; amt: AmtTier[];
  state: Partial<Record<string, number>>; escrow: number; reno: number; construction: number; ficoTiers: [number, number][]; fhaHB: number;
  grid?: GridSet; offered: Partial<Record<Channel, boolean>>; minFico?: number; maxDti?: number; maxLtv?: number;
  cap: Partial<Record<Channel, number>>; lpcPct: number; lpcMax: number;
  custom: CustomResolved[];
}
export type CustomResolved = CustomAdj & { from: string; changedAt?: string; off?: boolean };
export interface Sourced<T> { v: T | undefined; from?: string } // from = node id where it was set

/** A single setting as seen from a node: its value and the node it comes from. */
export function scalarAt<K extends ScalarKey>(tree: Tree, id: string, k: K): Sourced<NonNullable<NodeSettings[K]>> {
  let out: Sourced<NonNullable<NodeSettings[K]>> = { v: undefined };
  for (const n of pathTo(id)) { const v = tree[n.id]?.[k]; if (v !== undefined) out = { v: v as NonNullable<NodeSettings[K]>, from: n.id }; }
  return out;
}
export function mapAt(tree: Tree, id: string, k: MapKey): Record<string, Sourced<number | boolean>> {
  const out: Record<string, Sourced<number | boolean>> = {};
  for (const n of pathTo(id)) for (const [key, v] of Object.entries(tree[n.id]?.[k] ?? {})) if (v !== undefined) out[key] = { v: v as number | boolean, from: n.id };
  return out;
}
export function customAt(tree: Tree, id: string): CustomResolved[] {
  let list: CustomResolved[] = [];
  for (const n of pathTo(id)) {
    const s = tree[n.id] ?? {};
    for (const [cid, ov] of Object.entries(s.customOv ?? {})) list = list.map((a) => (a.id === cid ? { ...a, ...(ov.v !== undefined ? { v: ov.v } : {}), off: !!ov.off, changedAt: n.id } : a));
    for (const a of s.custom ?? []) list.push({ ...a, from: n.id });
  }
  return list;
}
const cache = new WeakMap<Tree, Map<string, Resolved>>();
/** Every setting for one product, after inheritance. */
export function resolve(tree: Tree, pid: string): Resolved {
  let m = cache.get(tree); if (!m) cache.set(tree, (m = new Map()));
  const hit = m.get(pid); if (hit) return hit;
  const id = productNode(pid), sc = <K extends ScalarKey>(k: K) => scalarAt(tree, id, k).v;
  const mp = (k: MapKey) => Object.fromEntries(Object.entries(mapAt(tree, id, k)).map(([key, s]) => [key, s.v]));
  const r: Resolved = {
    priceAdj: sc("priceAdj") ?? 0, channelAdj: mp("channelAdj") as Resolved["channelAdj"], lockAdj: mp("lockAdj") as Resolved["lockAdj"], amt: sc("amt") ?? [],
    state: mp("state") as Resolved["state"], escrow: sc("escrow") ?? 0, reno: sc("reno") ?? 0, construction: sc("construction") ?? 0,
    ficoTiers: sc("ficoTiers") ?? [], fhaHB: sc("fhaHB") ?? 0, grid: sc("grid"), offered: mp("offered") as Resolved["offered"],
    minFico: sc("minFico"), maxDti: sc("maxDti"), maxLtv: sc("maxLtv"), cap: mp("cap") as Resolved["cap"], lpcPct: sc("lpcPct") ?? 0, lpcMax: sc("lpcMax") ?? 0,
    custom: customAt(tree, id).filter((a) => !a.off),
  };
  m.set(pid, r);
  return r;
}

/** Nodes below `id` that set their own value for a setting (so a change here won't reach them). */
export function overriddenBelow(tree: Tree, id: string, k: ScalarKey | MapKey, key?: string): TreeNode[] {
  return descendants(id).filter((n) => {
    const s = tree[n.id]; if (!s) return false;
    if ((MAPS as string[]).includes(k)) { const m = s[k as MapKey] as Record<string, unknown> | undefined; return !!m && (key ? m[key] !== undefined : Object.keys(m).length > 0); }
    return s[k as ScalarKey] !== undefined;
  });
}
/** How many settings a node sets itself (for the tree badges). */
export function setHereCount(tree: Tree, id: string): number {
  const s = tree[id]; if (!s) return 0;
  return SCALARS.filter((k) => s[k] !== undefined).length
    + MAPS.reduce((t, k) => t + Object.values((s[k] as Record<string, unknown>) ?? {}).filter((v) => v !== undefined).length, 0)
    + (s.custom?.length ?? 0) + Object.keys(s.customOv ?? {}).length;
}

/* ---------- edits (pure: return a new tree) ---------- */
const clone = (t: Tree) => structuredClone(t);
const tidy = (t: Tree, id: string) => {
  const s = t[id]; if (!s) return;
  for (const k of MAPS) { const m = s[k] as Record<string, unknown> | undefined; if (m && !Object.values(m).some((v) => v !== undefined)) delete s[k]; }
  if (s.custom && !s.custom.length) delete s.custom;
  if (s.customOv && !Object.keys(s.customOv).length) delete s.customOv;
  if (!Object.keys(s).length) delete t[id];
};
export function setScalar<K extends ScalarKey>(t: Tree, id: string, k: K, v: NodeSettings[K] | undefined): Tree {
  const n = clone(t), s = (n[id] ??= {});
  if (v === undefined) delete s[k]; else s[k] = structuredClone(v);
  tidy(n, id); return n;
}
export function setMapKey(t: Tree, id: string, k: MapKey, key: string, v: number | boolean | undefined): Tree {
  const n = clone(t), s = (n[id] ??= {}), m = ((s[k] as Record<string, number | boolean | undefined>) ??= {});
  if (v === undefined) delete m[key]; else m[key] = v;
  tidy(n, id); return n;
}
export function addCustom(t: Tree, id: string, a: CustomAdj): Tree {
  const n = clone(t); (n[id] ??= {}).custom = [...(n[id].custom ?? []), structuredClone(a)]; return n;
}
export function updateCustom(t: Tree, id: string, cid: string, patch: Partial<CustomAdj> | null): Tree {
  const n = clone(t), s = n[id]; if (!s?.custom) return n;
  s.custom = patch ? s.custom.map((a) => (a.id === cid ? { ...a, ...structuredClone(patch) } : a)) : s.custom.filter((a) => a.id !== cid);
  if (!patch) for (const k of Object.keys(n)) { if (n[k].customOv?.[cid]) { delete n[k].customOv![cid]; tidy(n, k); } }
  tidy(n, id); return n;
}
/** Change an inherited custom adjuster at a lower level (amount or on/off); null removes the change. */
export function overrideCustom(t: Tree, id: string, cid: string, ov: { v?: number; off?: boolean } | null): Tree {
  const n = clone(t), s = (n[id] ??= {});
  if (ov) (s.customOv ??= {})[cid] = ov; else if (s.customOv) delete s.customOv[cid];
  tidy(n, id); return n;
}
export const newCustomId = (t: Tree) => {
  const ids = new Set(Object.values(t).flatMap((s) => (s.custom ?? []).map((a) => a.id)));
  let i = 1; while (ids.has(`CA-${i}`)) i++; return `CA-${i}`;
};
