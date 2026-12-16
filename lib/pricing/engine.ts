/**
 * The product and pricing engine. Pure functions: a scenario and the lender's settings in, prices out.
 *
 * Price build-up for one rate:
 *   base price (rate sheet + market move)  + adjustments (lock period, channel, LLPAs or grids, lender adjusters)
 *   = net price, capped at the channel's maximum, minus lender-paid broker comp = final price.
 * Price 100 = par. Above par is a credit to the borrower (or premium to a correspondent); below is points.
 */
import { ltvBasis, type Txn } from "./basis";
import { customMatches, resolve, type CondFacts } from "./tree";
import type { Channel, PricingConfig } from "./config";
import {
  FEATURE_LABEL, FICO9, FICO9_L, FNMA, LLPA_SOURCE, PRODUCTS, RULES, productById,
  type Feature, type ProductType, type Occupancy, type Product, type PropType, type Purpose,
} from "./products";

export interface Scenario {
  channel: Channel; purpose: Purpose; occupancy: Occupancy; propType: PropType; units: number;
  amount: number;            // base loan amount
  value: number; sales: number; subFin: number;
  fico: number; dti: number | null; state: string;
  fthb: boolean; ami100: boolean; escrowWaived: boolean;
  areaLimit: number;         // county conforming limit, 1 unit (0 = baseline)
  fhaAreaLimit: number;      // county FHA limit, 1 unit (0 = floor)
  vaEligible: boolean; usdaEligible: boolean;
  lockDays: number;
  comp: "LPC" | "BPC";       // lender-paid or borrower-paid broker comp (wholesale only)
  txn?: Txn;                 // standard (default), renovation or construction-to-permanent
  reno?: number;             // renovation costs
  lot?: number; build?: number; // construction: lot price, construction costs
  closing?: string;          // construction: "Single-Closing" or "Two-Closing"
}
export interface Adj { n: string; v: number; src: string }

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const ltvPct = (v: number) => Math.ceil(v * 10000 - 1e-6) / 100;          // percent, rounded up to 2 decimals
const colOf = (cols: number[], pct: number) => cols.findIndex((c) => pct <= c + 1e-9);
const rowOf = (rows: number[], fico: number) => rows.findIndex((f) => fico >= f);
const fmtP = (v: number) => v.toFixed(2).replace(/\.?0+$/, "") + "%";
const usd0 = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const unitsOf = (s: Scenario) => Math.min(4, Math.max(1, Math.round(s.units || 1)));
export const FIN_PCT: Partial<Record<Product["type"], number>> = { FHA: 0.0175, VA: 0.0215, "USDA-RD": 0.01 };
export const pmt = (amt: number, ratePct: number, years: number) => { const i = ratePct / 100 / 12, n = years * 12; return i ? (amt * i) / (1 - Math.pow(1 + i, -n)) : amt / n; };

/* ---------- limits and ratios ---------- */
const scaled = (base: number[], ceil: number[], u: number, area1: number) => Math.min(ceil[u - 1], Math.round(base[u - 1] * Math.max(1, area1 / base[0])));
export const confLimit = (c: PricingConfig, s: Scenario) => scaled(c.limits.conf, c.limits.confCeil, unitsOf(s), s.areaLimit || c.limits.conf[0]);
export const fhaLimit = (c: PricingConfig, s: Scenario) => scaled(c.limits.fha, c.limits.fhaCeil, unitsOf(s), s.fhaAreaLimit || c.limits.fha[0]);
export const isHighBalance = (c: PricingConfig, s: Scenario) => s.amount > c.limits.conf[unitsOf(s) - 1] && s.amount <= confLimit(c, s);
export function ratios(s: Scenario) {
  const { basis, how } = ltvBasis({ purchase: s.purpose === "Purchase", txn: s.txn ?? "Standard", value: s.value, sales: s.sales, reno: s.reno ?? 0, lot: s.lot ?? 0, build: s.build ?? 0 });
  const ltv = basis ? s.amount / basis : 0, cltv = basis ? (s.amount + (s.subFin || 0)) / basis : 0;
  return { basis, how, ltv, cltv, ltvP: ltvPct(ltv), cltvP: ltvPct(cltv) };
}
export const totalLoan = (s: Scenario, p: Product) => Math.round(s.amount * (1 + (FIN_PCT[p.type] ?? 0)));
/** The product's lender settings after inheritance down the product tree. */
export const settingsFor = (c: PricingConfig, p: Product | string) => resolve(c.tree, typeof p === "string" ? p : p.id);
export const offered = (c: PricingConfig, p: Product, ch: Channel) => settingsFor(c, p).offered[ch] !== false;
export const ruleFor = (c: PricingConfig, p: Product) => {
  const base = RULES[p.type], o = settingsFor(c, p);
  return { ...base, minFico: o.minFico ?? base.minFico, maxDti: o.maxDti ?? base.maxDti, overlayMaxLtv: o.maxLtv };
};

/* ---------- eligibility ---------- */
export function maxLtvFor(c: PricingConfig, s: Scenario, p: Product): { max: number | null; why?: string; notes: string[] } {
  const R = ruleFor(c, p), u = unitsOf(s), occ = R.occ[s.occupancy], notes: string[] = [];
  if (!occ) return { max: null, why: `${p.type === "USDA-RD" ? "USDA" : p.type} loans must be the borrower's primary residence.`, notes };
  let max = occ[s.purpose][u - 1];
  if (max == null) return { max: null, why: `Not offered for a ${u}-unit ${lower(s.occupancy)} ${lower(s.purpose)}.`, notes };
  if (p.type === "Conventional") {
    if (s.purpose === "Purchase" && max > 95 && !s.fthb) { max = 95; notes.push("Over 95% LTV on a purchase needs a first-time homebuyer."); }
    if (s.purpose === "Rate/term refinance" && max > 95) notes.push("Over 95% LTV on a limited cash-out refinance needs the existing loan to be owned by Fannie Mae.");
    if (isHighBalance(c, s) && s.purpose !== "Cash-out refinance" && u === 1) max = Math.min(max, 95);
    if (s.propType === "Manufactured") max = Math.min(max, s.purpose === "Cash-out refinance" ? 65 : 95);
  }
  if (p.type === "Conventional" && s.txn === "Construction" && max > 95) { max = 95; notes.push("Construction-to-permanent: 95% maximum LTV."); }
  if (R.overlayMaxLtv != null && max > R.overlayMaxLtv) { max = R.overlayMaxLtv; notes.push(`Lender overlay: ${R.overlayMaxLtv}% maximum LTV.`); }
  if (p.type === "Jumbo") { if (s.amount > 2000000) max = Math.min(max, 70); else if (s.amount > 1500000) max = Math.min(max, 80); }
  if (p.type === "Non-QM" && s.fico < 700) max = Math.min(max, 80);
  return { max, notes };
}

export interface Eligibility { ok: boolean; reasons: string[]; notes: string[]; ltv: number; cltv: number; maxLtv: number | null }
export function eligibility(c: PricingConfig, s: Scenario, p: Product): Eligibility {
  const R = ruleFor(c, p), u = unitsOf(s), q = ratios(s), reasons: string[] = [], notes: string[] = [];
  if (!offered(c, p, s.channel)) reasons.push(`Not offered to ${s.channel === "Wholesale" ? "wholesale brokers" : "non-delegated correspondents"} right now.`);
  if (!R.prop.includes(s.propType)) reasons.push(`${s.propType} properties aren't eligible for ${p.name}.`);
  const m = maxLtvFor(c, s, p);
  if (m.max == null) reasons.push(m.why!);
  else {
    notes.push(...m.notes);
    if (q.ltvP > m.max + 1e-9) reasons.push(`LTV ${fmtP(q.ltvP)} is over the ${fmtP(m.max)} maximum.`);
    else if (!R.cltvFree && q.cltvP > m.max + 1e-9) reasons.push(`CLTV ${fmtP(q.cltvP)} is over the ${fmtP(m.max)} maximum.`);
  }
  if (!(s.fico > 0)) reasons.push("Enter a credit score.");
  else if (s.fico < R.minFico) reasons.push(`Credit score ${s.fico} is under the ${R.minFico} minimum.`);
  if (s.dti != null && s.dti > R.maxDti + 1e-9) reasons.push(`DTI ${(s.dti * 100).toFixed(1)}% is over the ${+(R.maxDti * 100).toFixed(2)}% maximum.`);
  if (R.minAmt && s.amount < R.minAmt) reasons.push(`Loan amount is under the ${usd0(R.minAmt)} minimum.`);
  if (R.maxAmt && s.amount > R.maxAmt) reasons.push(`Loan amount is over the ${usd0(R.maxAmt)} maximum.`);
  if (R.limit === "conf") {
    const lim = confLimit(c, s);
    if (s.amount > lim) reasons.push(`Loan amount is over the ${c.limits.year} conforming limit of ${usd0(lim)} for a ${u}-unit property in this area. Price it as Jumbo.`);
    else if (isHighBalance(c, s)) notes.push(`High-balance loan: over the ${usd0(c.limits.conf[u - 1])} baseline limit.`);
  }
  if (R.limit === "fha") { const lim = fhaLimit(c, s); if (s.amount > lim) reasons.push(`Base loan amount is over the FHA limit of ${usd0(lim)} for a ${u}-unit property in this county (${c.limits.fhaYear} limits).`); }
  if (R.limit === "jumbo" && s.amount <= confLimit(c, s)) reasons.push(`Loan amount is within the conforming limit of ${usd0(confLimit(c, s))}. Price it as Conventional.`);
  if (R.need === "va" && !s.vaEligible) reasons.push("The borrower needs VA eligibility (a Certificate of Eligibility).");
  if (R.need === "usda" && !s.usdaEligible) reasons.push("The property and household income must meet USDA area and income limits.");
  if (s.escrowWaived) {
    if (R.noEscrowWaiver) reasons.push("Escrows can't be waived on government loans.");
    else if (R.escrowMaxLtv && q.ltvP > R.escrowMaxLtv) reasons.push(`An escrow waiver needs an LTV of ${R.escrowMaxLtv}% or less.`);
  }
  const tx = txnRules(s, p, q.basis); reasons.push(...tx.reasons); notes.push(...tx.notes);
  if (p.type === "Conventional" && q.ltvP > 80) notes.push("Mortgage insurance required (LTV over 80%).");
  if (p.type === "FHA") notes.push("Upfront MIP of 1.75% is financed; annual MIP applies.");
  if (p.type === "VA") notes.push("VA funding fee financed (2.15% shown; depends on down payment and prior use, waived for exempt veterans).");
  if (p.type === "USDA-RD") notes.push("USDA guarantee fee of 1.00% is financed.");
  return { ok: !reasons.length, reasons, notes, ltv: q.ltv, cltv: q.cltv, maxLtv: m.max };
}

/** Renovation and construction-to-permanent eligibility (agency rules plus sample lender overlays). */
export const TXN_TYPES: Record<Exclude<Txn, "Standard">, ProductType[]> = { Renovation: ["Conventional", "FHA", "VA"], Construction: ["Conventional", "FHA", "VA", "USDA-RD"] };
export const FHA_LIMITED_203K_MAX = 75000; // FHA Mortgagee Letter 2024-13
export function txnRules(s: Scenario, p: Product, basis: number): { reasons: string[]; notes: string[] } {
  const reasons: string[] = [], notes: string[] = [], txn = s.txn ?? "Standard";
  if (txn === "Standard") return { reasons, notes };
  const what = txn === "Renovation" ? "renovation" : "construction-to-permanent";
  if (!TXN_TYPES[txn].includes(p.type)) reasons.push(`${p.name} isn't offered for ${what} loans.`);
  if (s.purpose === "Cash-out refinance") reasons.push(`Cash-out refinances aren't eligible for ${what} loans.`);
  if (txn === "Renovation") {
    const reno = s.reno ?? 0;
    if (!(reno > 0)) reasons.push("Enter the renovation costs.");
    else if (p.type === "Conventional") {
      const manuf = s.propType === "Manufactured", cap = manuf ? Math.min(50000, basis * 0.5) : basis * 0.75;
      if (reno > cap + 0.5) reasons.push(`Renovation costs of ${usd0(reno)} are over the ${manuf ? "manufactured home limit (lesser of $50,000 or 50%)" : "75% limit"}: ${usd0(cap)} for this loan.`);
    } else if (p.type === "FHA") notes.push(reno <= FHA_LIMITED_203K_MAX ? "FHA Limited 203(k): renovation costs up to $75,000, no structural work." : "FHA Standard 203(k): renovation costs over $75,000 need an FHA-approved 203(k) consultant.");
  } else {
    if (!((s.build ?? 0) > 0)) reasons.push("Enter the construction costs.");
    if (s.purpose === "Purchase" && !((s.lot ?? 0) > 0) && !(s.sales > 0)) reasons.push("Enter the lot price.");
    if (s.closing === "Two-Closing") notes.push("Two-closing: this prices the permanent loan. The construction loan closes separately.");
  }
  return { reasons, notes };
}

/* ---------- price adjustments ---------- */
export function adjustments(c: PricingConfig, s: Scenario, p: Product, lockDays = s.lockDays): { adj: Adj[]; na: string | null } {
  const out: Adj[] = [], q = ratios(s), u = unitsOf(s), purpose = s.purpose, T = settingsFor(c, p);
  const push = (n: string, v: number, src: string, keep = false) => { if (keep || Math.abs(v) > 1e-9) out.push({ n, v: r3(v), src }); };
  push(`${lockDays}-day lock period`, T.lockAdj[lockDays] ?? 0, "Lock period");
  if (s.channel !== "Wholesale") push("Non-delegated correspondent price (servicing released)", T.channelAdj[s.channel] ?? 0, "Channel");
  else push("Wholesale channel adjustment", T.channelAdj.Wholesale ?? 0, "Channel");
  let na: string | null = null;
  if (p.llpa === "FNMA") {
    const T = FNMA[purpose], col = colOf(T.cols, q.ltvP), lbl = T.labels[col] ?? "";
    const waived = s.fthb && s.ami100 && purpose !== "Cash-out refinance" && s.occupancy === "Primary residence";
    if (waived) push("Fannie Mae LLPAs waived: first-time homebuyer with income at or under 100% of AMI", 0, LLPA_SOURCE, true);
    else if (col >= 0) {
      const row = rowOf(FICO9, s.fico);
      if (!T.termOver15Only || p.term > 15) push(`Credit score ${FICO9_L[row]} / LTV ${lbl} (${lower(purpose)})`, -T.grid[row][col], LLPA_SOURCE);
      const f = (k: Feature, on: boolean) => { if (on) push(`${FEATURE_LABEL[k]}, LTV ${lbl}`, -T.feat[k][col], LLPA_SOURCE); };
      f("second", s.occupancy === "Second home"); f("invest", s.occupancy === "Investment property");
      f("condo", s.propType === "Condo"); f("manuf", s.propType === "Manufactured"); f("units", u > 1);
      f("hb", isHighBalance(c, s)); f("sub", (s.subFin || 0) > 0);
    }
  } else if (p.llpa === "GOV") {
    const tiers = T.ficoTiers, g = tiers.find(([f]) => s.fico >= f) ?? tiers[tiers.length - 1];
    if (g) push(`Credit score ${s.fico}`, g[1], "Lender adjuster");
    if (p.type === "FHA" && s.amount > c.limits.fha[u - 1]) push("FHA high-balance (over the national floor limit)", T.fhaHB, "Lender adjuster");
  } else {
    const G = T.grid;
    const row = G ? rowOf(G.rows, s.fico) : -1, col = G ? colOf(G.cols, q.ltvP) : -1;
    const v = !G || row < 0 || col < 0 ? null : G.grid[row][col];
    if (!G) na = "No investor grid is set for this product.";
    else if (v == null) na = `No price for a ${s.fico} credit score at ${fmtP(q.ltvP)} LTV.`;
    else push(`Credit score ${row === 0 ? "≥" + G.rows[0] : `${G.rows[row]}–${G.rows[row - 1] - 1}`} / LTV ≤${G.cols[col]}%`, v, "Investor grid");
    if (G) {
      if (purpose === "Cash-out refinance") push("Cash-out refinance", G.co, "Investor grid");
      if (s.occupancy === "Second home") push("Second home", G.second, "Investor grid");
      if (s.occupancy === "Investment property") push("Investment property", G.invest, "Investor grid");
      if (s.amount > 2000000) push("Loan amount over $2,000,000", G.over2 ?? 0, "Investor grid");
      else if (s.amount > 1500000) push("Loan amount over $1,500,000", G.over15 ?? 0, "Investor grid");
    }
  }
  const ai = T.amt.findIndex((b) => s.amount <= b.to);
  if (ai >= 0) {
    const a = T.amt[ai], from = ai ? T.amt[ai - 1].to + 1 : 0;
    push(a.to >= 1e11 ? `Loan amount ${usd0(from)} and up` : `Loan amount ${usd0(from)} to ${usd0(a.to)}`, a.v, "Lender adjuster");
  }
  if (s.state && T.state[s.state]) push(`Property state: ${s.state}`, T.state[s.state]!, "Lender adjuster");
  if (s.escrowWaived && !RULES[p.type].noEscrowWaiver) push("Escrow waiver", T.escrow, "Lender adjuster");
  if (s.txn === "Renovation") push("Renovation loan", T.reno, "Lender adjuster");
  if (s.txn === "Construction") push("Construction-to-permanent loan", T.construction, "Lender adjuster");
  push("Lender price adjustment", T.priceAdj, "Lender adjuster");
  const facts: CondFacts = { fico: s.fico, ltv: q.ltvP, cltv: q.cltvP, amount: s.amount, dti: s.dti == null ? null : +(s.dti * 100).toFixed(2), units: u, lockDays,
    occupancy: s.occupancy, propType: s.propType, purpose, state: s.state, txn: s.txn ?? "Standard", channel: s.channel };
  for (const a of T.custom) if (customMatches(a, facts)) push(a.name, a.v, "Custom adjuster");
  return { adj: out, na };
}

/* ---------- rate sheet ---------- */
export const sheetRates = (c: PricingConfig, pid: string) => (c.prices[pid] ?? []).map((x) => x[0]);
export function sheetPrice(c: PricingConfig, pid: string, r: number): number | null {
  const t = c.prices[pid]; if (!t?.length) return null;
  const hit = t.find((x) => Math.abs(x[0] - r) < 1e-6); if (hit) return hit[1];
  if (t.length < 2) return t[0][1];
  let i = t.findIndex((x) => x[0] > r); if (i <= 0) i = i === 0 ? 1 : t.length - 1;
  const [a, b] = [t[i - 1], t[i]];
  return a[1] + ((b[1] - a[1]) * (r - a[0])) / (b[0] - a[0]);
}
export const basePrice = (c: PricingConfig, pid: string, r: number) => r3((sheetPrice(c, pid, r) ?? 0) + (c.sheet.move || 0));
export const capOf = (c: PricingConfig, s: Scenario, pid: string) => settingsFor(c, pid).cap[s.channel] ?? 104.5;
/** Lender-paid comp for this product: the lower of the comp % and the dollar maximum. */
export const lpcPctFor = (c: PricingConfig, pid: string, amount: number) => { const t = settingsFor(c, pid); return amount > 0 ? r3(Math.min(t.lpcPct, (t.lpcMax / amount) * 100)) : 0; };
export const compPoints = (c: PricingConfig, s: Scenario, pid: string) =>
  s.channel !== "Wholesale" || s.comp === "BPC" || !(s.amount > 0) ? 0 : lpcPctFor(c, pid, s.amount);

export interface Quote {
  pid: string; rate: number; base: number; adj: Adj[]; na: string | null; sum: number; net: number;
  cap: number; capped: boolean; comp: number; final: number; dollars: number; pi: number; total: number; term: number;
}
/** Price one rate. `o.base` replaces the sheet price (a locked base); `o.adj` replaces the adjustments. */
export function quote(c: PricingConfig, s: Scenario, pid: string, r: number, o: { base?: number; adj?: Adj[]; lockDays?: number } = {}): Quote {
  const p = productById(pid)!, A = o.adj ? { adj: o.adj, na: null } : adjustments(c, s, p, o.lockDays ?? s.lockDays);
  const base = o.base ?? basePrice(c, pid, r);
  const sum = A.adj.reduce((t, a) => t + a.v, 0), net = r3(base + sum), cap = capOf(c, s, pid), capped = Math.min(net, cap);
  const comp = compPoints(c, s, pid), final = r3(capped - comp), total = totalLoan(s, p);
  return { pid, rate: r, base, adj: A.adj, na: A.na, sum: r3(sum), net, cap, capped: net > cap, comp, final,
    dollars: ((final - 100) / 100) * s.amount, pi: pmt(total, r, p.term), total, term: p.term };
}
/** Every rate on the sheet from deep discount (final ≥ 96.5) up to the first rate that hits the price cap. */
export function ladder(c: PricingConfig, s: Scenario, pid: string, lockDays = s.lockDays) {
  const p = productById(pid)!, A = adjustments(c, s, p, lockDays), rows: Quote[] = [];
  let capHit = false;
  for (const r of sheetRates(c, pid)) {
    const q = quote(c, s, pid, r, { adj: A.adj });
    if (q.final < 96.5) continue;
    if (capHit) break;
    if (q.capped) capHit = true;
    rows.push(q);
  }
  return { rows, par: rows.find((q) => q.final >= 100 - 1e-9) ?? null, na: A.na, adj: A.adj };
}
export const pickAt = (rows: Quote[], target: number) => rows.find((q) => q.final >= target - 1e-9) ?? rows[rows.length - 1] ?? null;

export interface SearchResult { p: Product; ok: boolean; reasons: string[]; notes: string[]; rows: Quote[]; par: Quote | null; best: Quote | null; adj: Adj[] }
/** Price the scenario across every product. Eligible products first, lowest rate at the target price first. */
export function search(c: PricingConfig, s: Scenario, target = 100): SearchResult[] {
  return PRODUCTS.map((p) => {
    const el = eligibility(c, s, p), L = ladder(c, s, p.id), reasons = [...el.reasons];
    if (L.na) reasons.push(L.na);
    if (!L.rows.length && !L.na) reasons.push("No rate on the sheet prices within range.");
    return { p, ok: !reasons.length, reasons, notes: el.notes, rows: L.rows, par: L.par, best: pickAt(L.rows, target), adj: L.adj };
  }).sort((a, b) => Number(b.ok) - Number(a.ok) || (a.ok && b.ok && a.best && b.best ? a.best.rate - b.best.rate || b.best.final - a.best.final : 0));
}
