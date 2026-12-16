/**
 * Lender pricing settings: rate sheet, lock terms, channel pricing, caps, compensation, adjusters,
 * investor grids for Jumbo and Non-QM, loan limits, overlays and which products are offered.
 * Values marked "sample" are invented lender settings; loan limits are official.
 */
import { PRODUCTS, type Product } from "./products";
import { ROOT, productNode, type Channel, type GridSet, type Tree } from "./tree";

export type { Channel, Grid } from "./tree";
export type SheetRow = [rate: number, price: number];
export interface PricingConfig {
  v: 2;
  sheet: { id: string; effective: string; move: number; note: string; history: { id: string; effective: string; move: number; note: string }[] };
  prices: Record<string, SheetRow[]>;                     // 30-day base prices by product
  lock: { days: number[]; extPerDay: number; extMax: number; relockFee: number; relockDays: number };
  tree: Tree;                                             // product tree: adjusters, rules, caps, comp, grids, custom adjusters
  limits: { year: number; conf: number[]; confCeil: number[]; fhaYear: number; fha: number[]; fhaCeil: number[] };
  apor: { y30: number; y15: number; asOf: string };       // average prime offer rates for the rate tests (sample)
}

/** Sample sheet: prices rise about 2.6 points per 1% of rate above the product's par rate, flattening as rates rise. */
export function genSheet(p: Product): SheetRow[] {
  const out: SheetRow[] = [];
  for (let k = -8; k <= 28; k++) {
    const r = +(Math.round(p.par * 8) / 8 + k * 0.125).toFixed(3), d = r - p.par;
    out.push([r, +(100 + 2.6 * d - 0.25 * d * d).toFixed(3)]);
  }
  return out;
}
export const sheetIdFor = (d: Date) => `RS-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;

export function defaultConfig(today: Date): PricingConfig {
  const t = new Date(today); t.setHours(8, 30, 0, 0);
  return {
    v: 2,
    sheet: { id: sheetIdFor(t) + "-1", effective: t.toISOString(), move: 0, note: "", history: [] },
    prices: Object.fromEntries(PRODUCTS.map((p) => [p.id, genSheet(p)])),
    lock: { days: [15, 30, 45, 60], extPerDay: 0.015, extMax: 30, relockFee: 0.125, relockDays: 30 },
    tree: defaultTree(),
    // Official: FHFA 2027 conforming limits; FHA 2026 limits (Mortgagee Letter 2025-23) until HUD publishes 2027.
    limits: { year: 2027, conf: [855400, 1095250, 1323900, 1645350], confCeil: [1283100, 1642875, 1985850, 2468025],
      fhaYear: 2026, fha: [541287, 693050, 837700, 1041125], fhaCeil: [1249125, 1599375, 1933200, 2402625] },
    apor: { y30: 7.05, y15: 6.4, asOf: "sample APOR, week of Nov 30, 2026" },
  };
}

const SAMPLE_JUMBO: GridSet = { cols: [60, 70, 75, 80, 85, 89.99], rows: [780, 760, 740, 720, 700],
  grid: [[0, 0, -0.125, -0.25, -0.5, -0.75], [0, -0.125, -0.25, -0.375, -0.75, -1], [-0.125, -0.25, -0.375, -0.5, -1, -1.375], [-0.25, -0.5, -0.75, -1, -1.5, null], [-0.5, -0.75, -1.125, -1.5, null, null]],
  co: -0.5, second: -0.375, invest: -1, over15: -0.25, over2: -0.5 };
const SAMPLE_NQM: GridSet = { cols: [60, 65, 70, 75, 80, 85], rows: [760, 740, 720, 700, 680, 660],
  grid: [[0, 0, -0.125, -0.25, -0.5, -1], [-0.125, -0.25, -0.375, -0.5, -0.75, -1.25], [-0.25, -0.375, -0.5, -0.75, -1, -1.5], [-0.5, -0.625, -0.75, -1, -1.5, -2], [-0.75, -1, -1.25, -1.5, -2, null], [-1.25, -1.5, -1.75, -2.25, null, null]],
  co: -0.5, second: -0.375, invest: -0.75 };
/** Sample lender settings, placed on the tree where they apply. */
export function defaultTree(): Tree {
  return {
    [ROOT]: {
      channelAdj: { Wholesale: 0, "Non-Delegated": -1.25 }, lockAdj: { 15: 0.125, 30: 0, 45: -0.125, 60: -0.25 },
      amt: [{ to: 99999, v: -1 }, { to: 149999, v: -0.5 }, { to: 199999, v: -0.25 }, { to: 399999, v: 0 }, { to: 1e12, v: 0.125 }],
      state: { TX: -0.125, NY: -0.25, FL: -0.125 }, escrow: -0.25, reno: -0.25, construction: -0.375,
      cap: { Wholesale: 104.5, "Non-Delegated": 103.5 }, lpcPct: 2, lpcMax: 25000,
    },
    "inv:ginnie": { ficoTiers: [[700, 0], [680, -0.125], [660, -0.25], [640, -0.5], [620, -0.875], [600, -1.5], [580, -2.25]] },
    "type:FHA": { fhaHB: -0.25 },
    "type:Jumbo": { grid: structuredClone(SAMPLE_JUMBO) },
    "type:Non-QM": { grid: structuredClone(SAMPLE_NQM) },
  };
}

/** Settings saved before the product tree (version 1) moved onto the tree, so nothing a lender set is lost. */
interface ConfigV1 { channel?: Record<Channel, number>; cap?: Record<Channel, number>; comp?: { lpcPct: number; maxDollars: number }; amt?: { to: number; v: number }[];
  state?: Record<string, number>; escrow?: number; txnAdj?: { Renovation: number; Construction: number }; gov?: { fico: [number, number][]; fhaHB: number };
  jumbo?: GridSet; nqm?: GridSet; overlay?: Record<string, { minFico?: number; maxDti?: number }>; offered?: Record<string, Partial<Record<Channel, boolean>>>;
  lock?: { adj?: Record<string, number> } }
export function treeFromV1(o: ConfigV1): Tree {
  const t = defaultTree(), r = t[ROOT];
  if (o.channel) r.channelAdj = { ...o.channel };
  if (o.cap) r.cap = { ...o.cap };
  if (o.comp) { r.lpcPct = o.comp.lpcPct; r.lpcMax = o.comp.maxDollars; }
  if (o.amt) r.amt = o.amt;
  if (o.state) r.state = { ...o.state };
  if (o.escrow != null) r.escrow = o.escrow;
  if (o.txnAdj) { r.reno = o.txnAdj.Renovation; r.construction = o.txnAdj.Construction; }
  if (o.lock?.adj) r.lockAdj = { ...o.lock.adj };
  if (o.gov) { t["inv:ginnie"].ficoTiers = o.gov.fico; t["type:FHA"].fhaHB = o.gov.fhaHB; }
  if (o.jumbo) t["type:Jumbo"].grid = { ...SAMPLE_JUMBO, ...o.jumbo };
  if (o.nqm) t["type:Non-QM"].grid = { ...SAMPLE_NQM, ...o.nqm };
  for (const [pid, ov] of Object.entries(o.overlay ?? {})) {
    const s = (t[productNode(pid)] ??= {});
    if (ov.minFico != null) s.minFico = ov.minFico;
    if (ov.maxDti != null) s.maxDti = ov.maxDti;
  }
  for (const [pid, of] of Object.entries(o.offered ?? {})) if (Object.keys(of).length) (t[productNode(pid)] ??= {}).offered = { ...of };
  return t;
}

/* ---------- edits a lender makes (pure: return a new config) ---------- */
const r3 = (v: number) => Math.round(v * 1000) / 1000;
export function publishSheet(c: PricingConfig, move: number, note: string, now: Date): PricingConfig {
  const n = structuredClone(c), prev = c.sheet, today = sheetIdFor(now);
  const seq = prev.id.startsWith(today) ? (+prev.id.split("-").pop()! || 1) + 1 : 1;
  n.sheet = { id: `${today}-${seq}`, effective: now.toISOString(), move: r3(move), note,
    history: [{ id: prev.id, effective: prev.effective, move: prev.move, note: prev.note }, ...prev.history].slice(0, 12) };
  return n;
}
export function setPrice(c: PricingConfig, pid: string, rate: number, price: number): PricingConfig {
  const n = structuredClone(c), row = n.prices[pid]?.find((x) => Math.abs(x[0] - rate) < 1e-6);
  if (row && isFinite(price)) row[1] = r3(price);
  return n;
}
export function exportCsv(c: PricingConfig): string {
  return "product_id,product_name,rate,price_30day\n" + PRODUCTS.flatMap((p) => (c.prices[p.id] ?? []).map(([r, v]) => `${p.id},"${p.name}",${r.toFixed(3)},${v.toFixed(3)}`)).join("\n");
}
export function importCsv(c: PricingConfig, text: string): { config: PricingConfig; products: string[]; rows: number; bad: number[] } {
  const next: Record<string, SheetRow[]> = {}, bad: number[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || /^product_id/i.test(line)) return;
    const cells = (line.match(/("([^"]*)"|[^,]*)(,|$)/g) ?? []).map((x) => x.replace(/,$/, "").replace(/^"|"$/g, "").trim()).filter((x, k, a) => k < a.length - 1 || x);
    const pid = cells[0], rate = parseFloat(cells.length >= 4 ? cells[2] : cells[1]), price = parseFloat(cells.length >= 4 ? cells[3] : cells[2]);
    if (!PRODUCTS.some((p) => p.id === pid) || !isFinite(rate) || !isFinite(price) || price < 80 || price > 120) { bad.push(i + 1); return; }
    (next[pid] ??= []).push([r3(rate), r3(price)]);
  });
  const n = structuredClone(c);
  Object.entries(next).forEach(([pid, rows]) => { n.prices[pid] = rows.sort((a, b) => a[0] - b[0]); });
  return { config: n, products: Object.keys(next), rows: Object.values(next).reduce((t, a) => t + a.length, 0), bad };
}
/** Fill anything missing in a saved config from the defaults (so older saved settings keep working). */
export function normalize(saved: unknown, today: Date): PricingConfig {
  const d = defaultConfig(today);
  if (!saved || typeof saved !== "object") return d;
  const v = (saved as { v?: number }).v;
  if (v !== 1 && v !== 2) return d;
  const s = saved as Partial<PricingConfig> & ConfigV1;
  const tree = v === 2 && s.tree ? s.tree : treeFromV1(s);
  return { v: 2, sheet: { ...d.sheet, ...s.sheet }, prices: { ...d.prices, ...s.prices },
    lock: { days: s.lock?.days ?? d.lock.days, extPerDay: s.lock?.extPerDay ?? d.lock.extPerDay, extMax: s.lock?.extMax ?? d.lock.extMax, relockFee: s.lock?.relockFee ?? d.lock.relockFee, relockDays: s.lock?.relockDays ?? d.lock.relockDays },
    tree, limits: d.limits, apor: { ...d.apor, ...s.apor } };
}
