/**
 * Fee quotes: a layer over SmartFees (Cotality, formerly ClosingCorp) for title, settlement, recording
 * and transfer-tax fees by county.
 *
 * The real build orders quotes from SmartFees (through Encompass Service Orders or SmartFees' API) behind the
 * `FeeVendor` shape below. The sandbox stand-in prices from SAMPLE rate rules for the sample states
 * (IL, IN, MI, OH, WI): the amounts are illustrative, not real rate cards, tax rates or county fee schedules.
 */
import type { DocAuthor, FeeQuote, FeeQuoteLine, Loan, LoanFee } from "../los/types";
import { FEE_CATALOG, disclosed } from "../domain/fees";
import { num } from "../domain/urla";

export const QUOTE_KINDS = ["Pre-qual", "Full"] as const;
/** Sample SmartFees provider directory (invented names). Lender-approved ones are on the written list. */
export const TITLE_DIRECTORY = ["Lakeview Title Co.", "Prairie Abstract & Title", "Keystone Escrow & Title", "First Harbor Settlement Services", "Northshore Land Title", "Great Lakes Title Agency"];

function hash(s: string) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const r2 = (n: number) => Math.round(n * 100) / 100;
const cat = (name: string) => FEE_CATALOG.find((f) => f.name === name)!;

/** SAMPLE state rules for the stand-in. Transfer taxes here are paid by the seller, as is customary in these states. */
const STATE: Record<string, { title: number; settle: number; cpl: number; rec: number; stateTT: number; countyTT: number; owners: "Seller" | "Borrower" }> = {
  IL: { title: 2.6, settle: 725, cpl: 25, rec: 107, stateTT: 0.001, countyTT: 0.0005, owners: "Seller" },
  IN: { title: 2.4, settle: 550, cpl: 25, rec: 55, stateTT: 0, countyTT: 0, owners: "Seller" },
  MI: { title: 2.7, settle: 600, cpl: 25, rec: 30, stateTT: 0.0075, countyTT: 0.0011, owners: "Seller" },
  OH: { title: 2.5, settle: 575, cpl: 40, rec: 34, stateTT: 0, countyTT: 0.004, owners: "Seller" },
  WI: { title: 2.3, settle: 500, cpl: 20, rec: 30, stateTT: 0.003, countyTT: 0, owners: "Seller" },
};
const DEFAULT = { title: 2.6, settle: 650, cpl: 35, rec: 75, stateTT: 0.001, countyTT: 0, owners: "Seller" as const };

export interface QuoteRequest { kind: FeeQuote["kind"]; titleProvider?: string; owners: boolean }
export interface FeeVendor { id: string; label: string; quote(l: Loan, req: QuoteRequest, at: string, by: DocAuthor): FeeQuote }

/** Why a quote can't be ordered now ("" = it can). */
export function quoteBlocker(l: Loan, req: QuoteRequest): string {
  if (l.stage >= 10) return "The loan has funded.";
  const p = l.urla.property;
  if (!/^[A-Z]{2}$/.test(p.state)) return "Enter the property state on the 1003 (section 4) first.";
  if (!p.county.trim()) return "Enter the property county on the 1003 (section 4): fees are priced by county.";
  if (!(num(p.value) > 0 || num(p.salesPrice) > 0)) return "Enter the property value or sales price first.";
  if (req.kind === "Full" && !TITLE_DIRECTORY.includes(req.titleProvider ?? "")) return "Pick the title and settlement provider for a full quote.";
  return "";
}

export const smartFeesSandbox: FeeVendor = {
  id: "smartfees-sandbox",
  label: "SmartFees (sandbox stand-in)",
  quote(l, req, at, by) {
    const p = l.urla.property, st = STATE[p.state] ?? DEFAULT, purchase = l.purpose === "Purchase";
    const price = num(p.salesPrice) || num(p.value), amt = l.amount;
    const h = hash(`${p.state}|${p.county}|${p.zip}`), countyAdj = 1 + ((h % 9) - 4) / 100; // counties differ a little
    const full = req.kind === "Full", prov = full ? req.titleProvider! : "";
    const line = (name: string, amount: number, basis: string, o: Partial<FeeQuoteLine> = {}): FeeQuoteLine => {
      const c = cat(name);
      return { name, sec: c.sec, amount: r2(amount), paidBy: "Borrower", provider: c.cat === "gov" ? "County Recorder" : prov, cat: c.cat, tol: c.tol, basis, ...o };
    };
    const lenders = (amt / 1000) * st.title * countyAdj * (purchase ? 1 : 0.6); // refinance rate on the lender's policy
    const lines: FeeQuoteLine[] = [
      line("Title: lender's title policy", Math.max(350, lenders), `${st.title.toFixed(2)} per $1,000 of loan amount${purchase ? "" : ", refinance rate"}`),
      line("Title: settlement fee", st.settle * countyAdj, "Settlement agent's closing fee"),
      line("Title: closing protection letter", st.cpl, "State-filed CPL charge"),
      line("Title: endorsements", 150 + (l.urla.l1.projectType.startsWith("Condominium") || l.urla.l1.projectType.startsWith("Planned") ? 100 : 0), "Standard lender endorsements (ALTA 8.1, 9)"),
      line("Title: search and exam", 275 * countyAdj, "County search"),
      line("Recording fee: mortgage", st.rec * countyAdj, `${p.county} County recording schedule`),
    ];
    if (purchase) {
      lines.push(line("Recording fee: deed", st.rec * countyAdj * 0.9, `${p.county} County recording schedule`));
      if (st.stateTT) lines.push(line("Transfer tax: state", price * st.stateTT, `${(st.stateTT * 100).toFixed(2)}% of the sales price`, { paidBy: "Seller" }));
      if (st.countyTT) lines.push(line("Transfer tax: county", price * st.countyTT, `${(st.countyTT * 100).toFixed(2)}% of the sales price`, { paidBy: "Seller" }));
      if (req.owners) lines.push(line("Title: owner's title policy (optional)", (price / 1000) * (st.title + 0.9) * countyAdj, "Owner's policy on the sales price", { paidBy: st.owners }));
    } else lines.push(line("Recording fee: release", 60 * countyAdj, "Release of the prior mortgage"));
    return {
      id: `SF-${String(100000 + (hash(l.id + at + req.kind) % 899999))}`, kind: req.kind, at, by,
      inputs: { state: p.state, county: p.county, zip: p.zip, purpose: l.purpose, amount: amt, price, value: num(p.value) || price, owners: req.owners },
      titleProvider: prov || undefined, guaranteed: full, lines,
    };
  },
};

/** How each quote line compares with the loan's current fees. */
export interface QuoteDiff { line: FeeQuoteLine; fee?: LoanFee; change: number; kind: "new" | "changed" | "same" }
export function diffQuote(l: Loan, q: FeeQuote): QuoteDiff[] {
  return q.lines.map((line) => {
    const fee = l.fees.find((f) => f.name === line.name);
    const change = r2(line.amount - (fee?.amount ?? 0));
    return { line, fee, change, kind: !fee ? "new" : Math.abs(change) < 0.005 && fee.paidBy === line.paidBy && (!line.provider || fee.provider === line.provider) ? "same" : "changed" };
  });
}

/** The loan's fees with the chosen quote lines applied. Pure, so the screen can preview tolerance before applying. */
export function withQuote(l: Loan, q: FeeQuote, names: string[], idBase: string): LoanFee[] {
  const fees = l.fees.map((f) => ({ ...f })), dis = disclosed(l);
  let k = 0;
  for (const line of q.lines.filter((x) => names.includes(x.name))) {
    const f = fees.find((x) => x.name === line.name);
    if (f) {
      f.amount = line.amount; f.paidBy = line.paidBy; if (line.provider) f.provider = line.provider;
      if (!dis) f.le = line.amount;
    } else {
      fees.push({ id: `${idBase}-${k++}`, sec: line.sec, name: line.name, amount: line.amount, le: dis ? null : line.amount, paidBy: line.paidBy,
        provider: line.provider || "", affiliate: false, cat: line.cat, tol: line.tol });
    }
  }
  return fees;
}

/**
 * Quotes applied after the Loan Estimate by override that still need a redisclosure sent. Newest first.
 * The warning clears once a redisclosure is sent after the override; one in progress (requested or drawn) is shown.
 */
export function overrideAlerts(l: Loan): { q: FeeQuote; redisclosure?: { status: string; at: string } }[] {
  const redis = (q: FeeQuote) => l.packages.filter((p) => p.kind === "Redisclosure" && p.status !== "Cancelled" && (p.drawnAt ?? p.requestedAt ?? p.sentAt ?? "") >= q.applied!.at);
  return (l.feeQuotes ?? []).filter((q) => q.applied?.override && !redis(q).some((p) => p.sentAt)).reverse().map((q) => {
    const r = redis(q).at(-1);
    return { q, redisclosure: r ? { status: r.status, at: (r.drawnAt ?? r.requestedAt)! } : undefined };
  });
}
