"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { toDate } from "@/lib/domain/calendar";
import { usePricingConfig } from "@/lib/pricing/store";
import { ratios, search, totalLoan, type Scenario, type SearchResult } from "@/lib/pricing/engine";
import { OCCUPANCIES, PROP_TYPES, PURPOSES } from "@/lib/pricing/products";
import { TXNS, TXN_LABEL, type Txn } from "@/lib/pricing/basis";
import { CONSTRUCTION_CLOSING, STATES } from "@/lib/domain/urla";
import { sheetLabel } from "../pipeline/LoanPricing";

const usd = (n: number) => (n < 0 ? "-$" : "$") + Math.round(Math.abs(n)).toLocaleString("en-US");
const START: Scenario = {
  channel: "Wholesale", purpose: "Purchase", occupancy: "Primary residence", propType: "Single family", units: 1,
  amount: 400000, value: 500000, sales: 500000, subFin: 0, fico: 740, dti: 0.38, state: "IL",
  fthb: false, ami100: false, escrowWaived: false, areaLimit: 0, fhaAreaLimit: 0, vaEligible: false, usdaEligible: false, lockDays: 30, comp: "LPC",
  txn: "Standard", reno: 0, lot: 0, build: 0, closing: "Single-Closing",
};

export default function QuickPricer({ initialDay }: { initialDay: string }) {
  const today = useMemo(() => toDate(initialDay), [initialDay]);
  const { config: c } = usePricingConfig(today);
  const [s, setS] = useState<Scenario>(START);
  const [target, setTarget] = useState(100);
  const [open, setOpen] = useState<string | null>(null);
  const set = <K extends keyof Scenario>(k: K, v: Scenario[K]) => setS((x) => ({ ...x, [k]: v }));
  const results = useMemo(() => search(c, s, target), [c, s, target]);
  const q = ratios(s);
  const nd = s.channel === "Non-Delegated", txn = s.txn ?? "Standard";

  const money = (k: "amount" | "value" | "sales" | "subFin" | "areaLimit" | "fhaAreaLimit" | "reno" | "lot" | "build", label: string, hint?: string) => (
    <label className="fld"><span>{label}</span><span className="moneywrap"><span className="pre">$</span>
      <input key={s[k]} defaultValue={s[k] ? s[k]!.toLocaleString("en-US") : ""} inputMode="decimal"
        onBlur={(e) => set(k, Math.round(Number(e.target.value.replace(/[^0-9.]/g, "")) || 0))} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} /></span>
      {hint && <em>{hint}</em>}</label>
  );
  const sel = <K extends keyof Scenario>(k: K, label: string, opts: readonly (string | number)[], parse: (v: string) => Scenario[K] = (v) => v as Scenario[K]) => (
    <label className="fld"><span>{label}</span><select value={String(s[k])} onChange={(e) => set(k, parse(e.target.value))}>{opts.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>
  );
  const check = (k: "fthb" | "ami100" | "escrowWaived" | "vaEligible" | "usdaEligible", label: string) => (
    <label className="chk"><input type="checkbox" checked={s[k]} onChange={(e) => set(k, e.target.checked)} />{label}</label>
  );

  return (
    <>
      <header className="top"><div className="wrap">
        <div className="brand"><div className="mark" aria-hidden>CR</div><div><b>Cobalt Ridge Wholesale</b><small>Quick Pricer</small></div></div>
        <span className="proto">Sandbox · sample rate sheet</span>
        <div className="me"><Link className="btn" href="/">Pipeline</Link><Link className="btn" href="/admin/pricing">Lender pricing settings</Link></div>
      </div></header>
      <main className="wrap">
        <h1>Quick Pricer</h1>
        <p className="sub">Price a scenario across every product, without a loan. {sheetLabel(c)}.</p>
        <div className="ppgrid">
          <div className="panel scn"><h3>Scenario</h3>
            <div className="form two">
              {sel("channel", "Channel", ["Wholesale", "Non-Delegated"])}
              {sel("purpose", "Loan purpose", PURPOSES)}
              {sel("occupancy", "Occupancy", OCCUPANCIES)}
              {sel("propType", "Property type", PROP_TYPES)}
              {sel("units", "Units", [1, 2, 3, 4], (v) => +v)}
              {sel("state", "State", STATES)}
              <label className="fld"><span>Transaction type</span><select value={txn} aria-label="Transaction type" onChange={(e) => set("txn", e.target.value as Txn)}>
                {TXNS.map((x) => <option key={x} value={x}>{TXN_LABEL[x]}</option>)}</select></label>
              {txn === "Construction" && sel("closing", "Construction closing", CONSTRUCTION_CLOSING)}
              {money("amount", "Base loan amount")}
              {money("value", txn === "Standard" ? "Appraised value" : "Appraised value (as completed)")}
              {s.purpose === "Purchase" && money("sales", "Sales price")}
              {txn === "Renovation" && money("reno", "Renovation costs")}
              {txn === "Construction" && s.purpose === "Purchase" && money("lot", "Lot price")}
              {txn === "Construction" && money("build", "Construction costs")}
              {money("subFin", "Subordinate financing")}
              <label className="fld"><span>Credit score</span><input type="number" min={300} max={850} value={s.fico} onChange={(e) => set("fico", +e.target.value)} /></label>
              <label className="fld"><span>DTI %</span><input type="number" min={0} max={100} step={0.1} value={s.dti == null ? "" : +(s.dti * 100).toFixed(1)} onChange={(e) => set("dti", e.target.value === "" ? null : +e.target.value / 100)} /></label>
              {sel("lockDays", "Lock period", c.lock.days, (v) => +v)}
              {!nd && sel("comp", "Broker comp", ["LPC", "BPC"], (v) => v as Scenario["comp"])}
              {money("areaLimit", "County conforming limit", "Blank = baseline")}
              <label className="fld"><span>Target price</span><select value={target} onChange={(e) => setTarget(+e.target.value)}>
                {[99, 99.5, 100, 100.5, 101, 102].map((t) => <option key={t} value={t}>{t === 100 ? "Par (100)" : t.toFixed(1)}</option>)}</select></label>
            </div>
            <div className="checkrow">
              {check("fthb", "First-time homebuyer")}{check("ami100", "Income at or under 100% AMI")}{check("escrowWaived", "Escrows waived")}
              {check("vaEligible", "VA eligible")}{check("usdaEligible", "USDA eligible")}
            </div>
            <div className="ppderived">LTV <b>{(q.ltv * 100).toFixed(2)}%</b> · CLTV <b>{(q.cltv * 100).toFixed(2)}%</b>{q.basis > 0 && <> · {q.how}: <b>${Math.round(q.basis).toLocaleString("en-US")}</b></>}</div>
          </div>

          <div className="panel"><h3>Results</h3>
            <div className="tw"><table className="dtable ppres">
              <thead><tr><th>Product</th><th>Status</th><th className="r">Rate</th><th className="r">Price</th><th className="r">{nd ? "Premium / discount" : "Credit / points"}</th><th className="r">P&amp;I</th></tr></thead>
              <tbody>{results.map((r) => <ResultRow key={r.p.id} r={r} s={s} nd={nd} open={open === r.p.id} toggle={() => setOpen(open === r.p.id ? null : r.p.id)} />)}</tbody>
            </table></div>
            <p className="savenote" style={{ marginTop: 8 }}>Rate shown is the lowest rate at or above the target price. Click a product for its adjustments and full rate ladder.</p>
          </div>
        </div>
      </main>
    </>
  );
}

function ResultRow({ r, s, nd, open, toggle }: { r: SearchResult; s: Scenario; nd: boolean; open: boolean; toggle: () => void }) {
  const b = r.best;
  return (
    <>
      <tr className={open ? "hl" : ""}>
        <td><button className="ppname" onClick={toggle} aria-expanded={open}><span>{open ? "▾" : "▸"}</span><span><b>{r.p.name}</b><span className="src">{r.p.investor}</span></span></button></td>
        <td>{r.ok ? <span className="pfchip ok">Eligible</span> : <span className="small neg">{r.reasons[0]}</span>}</td>
        <td className="r num">{r.ok && b ? `${b.rate.toFixed(3)}%` : "—"}</td>
        <td className="r num">{r.ok && b ? b.final.toFixed(3) : "—"}</td>
        <td className="r num">{r.ok && b ? `${b.dollars >= 0 ? (nd ? "Premium " : "Credit ") : (nd ? "Discount " : "Points ")}${usd(Math.abs(b.dollars))}` : "—"}</td>
        <td className="r num">{r.ok && b ? usd(b.pi) : "—"}</td>
      </tr>
      {open && (
        <tr className="ppdet"><td colSpan={6}>
          {!r.ok && <div className="tolbar bad" style={{ marginBottom: 10 }}><span className="dot no">✕</span><div><b>Not eligible</b><span>{r.reasons.join(" ")}</span></div></div>}
          {r.notes.length > 0 && <p className="savenote">{r.notes.join(" ")}</p>}
          <div className="ppdetail">
            <div className="tw"><table className="dtable">
              <thead><tr><th>Adjustment</th><th className="r">Price</th></tr></thead>
              <tbody>{r.adj.length ? r.adj.map((a, i) => <tr key={i}><td>{a.n}<span className="src">{a.src}</span></td><td className={`r num ${a.v < 0 ? "neg" : a.v > 0 ? "pos" : ""}`}>{(a.v > 0 ? "+" : "") + a.v.toFixed(3)}</td></tr>)
                : <tr><td colSpan={2} className="muted">No adjustments</td></tr>}
                {b && b.comp > 0 && <tr><td>Lender-paid broker comp<span className="src">Comp plan</span></td><td className="r num neg">-{b.comp.toFixed(3)}</td></tr>}
              </tbody></table></div>
            <div className="tw"><table className="dtable">
              <thead><tr><th>Rate</th><th className="r">Price</th><th className="r">{nd ? "Premium / discount" : "Credit / points"}</th><th className="r">P&amp;I</th></tr></thead>
              <tbody>{r.rows.map((q) => (
                <tr key={q.rate} className={b && q.rate === b.rate ? "picked" : ""}>
                  <td className="num">{q.rate.toFixed(3)}%{r.par && q.rate === r.par.rate && <span className="tagp">Par</span>}{q.capped && <span className="tagp">Cap</span>}</td>
                  <td className="r num">{q.final.toFixed(3)}</td>
                  <td className={`r num ${q.dollars < 0 ? "neg" : "pos"}`}>{usd(q.dollars)}</td>
                  <td className="r num">{usd(q.pi)}</td>
                </tr>))}</tbody></table></div>
          </div>
          <p className="savenote" style={{ marginTop: 8 }}>Total loan amount {usd(totalLoan(s, r.p))}{totalLoan(s, r.p) > s.amount ? " (includes financed fee)" : ""}.</p>
        </td></tr>
      )}
    </>
  );
}
