"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toDate } from "@/lib/domain/calendar";
import { usePricingConfig } from "@/lib/pricing/store";
import { exportCsv, importCsv, publishSheet, setPrice, type PricingConfig } from "@/lib/pricing/config";
import { Num } from "./controls";
import ProductTree from "./ProductTree";
import { FICO9_L, FNMA, LLPA_SOURCE, PRODUCTS } from "@/lib/pricing/products";
import { sheetLabel } from "../../pipeline/LoanPricing";

type Tab = "tree" | "sheet" | "lock" | "apor" | "reference";
const TABS: [Tab, string][] = [["tree", "Product tree"], ["sheet", "Rate sheet"], ["lock", "Lock terms"], ["apor", "Compliance: APOR"], ["reference", "Agency data (read only)"]];
const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export default function LenderPricing({ initialDay }: { initialDay: string }) {
  const today = useMemo(() => toDate(initialDay), [initialDay]);
  const { config: c, update, reset } = usePricingConfig(today);
  const [tab, setTab] = useState<Tab>("tree");
  const [msg, setMsg] = useState("");
  const edit = (fn: (n: PricingConfig) => void, note = "Saved.") => { update((old) => { const n = structuredClone(old); fn(n); return n; }); setMsg(note); };

  return (
    <>
      <header className="top adm"><div className="wrap">
        <div className="brand"><div className="mark" aria-hidden>CR</div><div><b>Cobalt Ridge Wholesale</b><small>Lender admin · pricing engine</small></div></div>
        <span className="proto">Sandbox · settings saved in this browser</span>
        <div className="me"><Link className="btn" href="/">Pipeline</Link><Link className="btn" href="/pricing">Quick Pricer</Link></div>
      </div></header>
      <main className="wrap">
        <h1>Lender pricing settings</h1>
        <p className="sub">{sheetLabel(c)}. Changes apply right away to every loan and the Quick Pricer. Locked loans keep the price they locked at.</p>
        {msg && <p className="savenote okmsg" role="status">{msg}</p>}
        <div className="admgrid">
          <nav className="admnav" aria-label="Settings sections">
            {TABS.map(([id, label]) => <button key={id} aria-current={tab === id ? "page" : undefined} onClick={() => { setTab(id); setMsg(""); }}>{label}</button>)}
            <button className="danger" onClick={() => { if (confirm("Restore every pricing setting to the sample defaults?")) { reset(); setMsg("Settings restored to the sample defaults."); } }}>Restore defaults</button>
          </nav>
          <div className="admmain">
            {tab === "tree" && <ProductTree c={c} update={update} setMsg={setMsg} />}
            {tab === "sheet" && <SheetTab c={c} update={update} setMsg={setMsg} />}
            {tab === "lock" && (
              <div className="panel"><h3>Lock periods</h3>
                <p className="savenote" style={{ marginTop: 0 }}>Lock periods offered: {c.lock.days.join(", ")} days. The price adjustment for each lock period is set on the <button className="lnk" onClick={() => setTab("tree")}>Product tree</button>, so it can differ by investor, loan type or product.</p>
                <h3 style={{ marginTop: 16 }}>Extensions and relocks</h3>
                <div className="kv">
                  <label>Extension cost per day (points)<Num label="Extension per day" step={0.005} value={c.lock.extPerDay} onSave={(v) => edit((n) => { n.lock.extPerDay = r3(v ?? 0); })} /></label>
                  <label>Maximum extension days in total<Num label="Max extension days" step={1} value={c.lock.extMax} onSave={(v) => edit((n) => { n.lock.extMax = Math.max(0, Math.round(v ?? 0)); })} /></label>
                  <label>Relock fee (points)<Num label="Relock fee" value={c.lock.relockFee} onSave={(v) => edit((n) => { n.lock.relockFee = r3(v ?? 0); })} /></label>
                  <label>Relock period (days)<select value={c.lock.relockDays} onChange={(e) => edit((n) => { n.lock.relockDays = +e.target.value; })}>{c.lock.days.map((d) => <option key={d}>{d}</option>)}</select></label>
                </div>
              </div>
            )}
            {tab === "apor" && (
              <div className="panel"><h3>Average prime offer rates (APOR)</h3>
                <p className="savenote" style={{ margin: "0 0 10px" }}>The compliance tests compare each loan&apos;s APR with APOR for its term (QM safe harbor, General QM price limit, HPML, high-cost). These are sample values; enter the FFIEC weekly APOR for the rate-set date. In production they load automatically.</p>
                <div className="kv">
                  <label>30-year fixed APOR (%)<Num label="30-year APOR" step={0.01} value={c.apor.y30} onSave={(v) => edit((n) => { n.apor.y30 = v ?? n.apor.y30; })} /></label>
                  <label>15-year fixed APOR (%)<Num label="15-year APOR" step={0.01} value={c.apor.y15} onSave={(v) => edit((n) => { n.apor.y15 = v ?? n.apor.y15; })} /></label>
                  <label style={{ flex: "1 1 280px" }}>Label<input className="cellin" style={{ width: "100%" }} key={c.apor.asOf} defaultValue={c.apor.asOf}
                    onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== c.apor.asOf) edit((n) => { n.apor.asOf = t; }); }} /></label>
                </div>
                <p className="savenote" style={{ marginTop: 10 }}>Loans with terms of 15 years or less use the 15-year APOR; longer terms use the 30-year APOR. Dollar thresholds (points and fees, HOEPA, QM price limits) use the CFPB&apos;s 2026 adjustments until 2027 values are published.</p>
              </div>
            )}
            {tab === "reference" && (
              <>
                <div className="panel"><h3>Loan limits</h3>
                  <div className="tw"><table className="dtable"><thead><tr><th>Units</th><th className="r">{c.limits.year} conforming baseline</th><th className="r">High-cost ceiling</th><th className="r">{c.limits.fhaYear} FHA floor</th><th className="r">FHA ceiling</th></tr></thead><tbody>
                    {[0, 1, 2, 3].map((i) => <tr key={i}><td>{i + 1}</td><td className="r num">{usd(c.limits.conf[i])}</td><td className="r num">{usd(c.limits.confCeil[i])}</td><td className="r num">{usd(c.limits.fha[i])}</td><td className="r num">{usd(c.limits.fhaCeil[i])}</td></tr>)}
                  </tbody></table></div>
                  <p className="savenote">FHFA 2027 conforming limits (announced Nov. 24, 2026). FHA 2026 limits (Mortgagee Letter 2025-23) until HUD publishes 2027 limits.</p></div>
                <div className="panel"><h3>{LLPA_SOURCE}: purchase, credit score by LTV (terms over 15 years)</h3>
                  <div className="tw"><table className="dtable grid"><thead><tr><th>Score</th>{FNMA.Purchase.labels.map((x) => <th key={x} className="r">{x}</th>)}</tr></thead><tbody>
                    {FNMA.Purchase.grid.map((row, i) => <tr key={i}><td>{FICO9_L[i]}</td>{row.map((v, j) => <td key={j} className="r num">{v.toFixed(3)}%</td>)}</tr>)}
                  </tbody></table></div>
                  <p className="savenote">Limited cash-out and cash-out grids and the attribute rows (condo, investment, second home, 2–4 units, manufactured, high balance, subordinate financing) are also built in. These are Fannie Mae&apos;s published numbers and aren&apos;t editable.</p></div>
              </>
            )}
          </div>
        </div>
      </main>
    </>
  );
}

function SheetTab({ c, update, setMsg }: { c: PricingConfig; update: (fn: (c: PricingConfig) => PricingConfig) => void; setMsg: (m: string) => void }) {
  const [pid, setPid] = useState("C30");
  const [move, setMove] = useState(0);
  const [note, setNote] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const download = () => {
    const url = URL.createObjectURL(new Blob([exportCsv(c)], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = `${c.sheet.id}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <>
      <div className="panel"><h3>Publish a market move</h3>
        <p className="savenote" style={{ margin: "0 0 10px" }}>Moves every price on the sheet up or down from the base prices below and publishes a new sheet number. Use negative numbers when prices get worse.</p>
        <div className="kv">
          <label>Market move (points)<input className="cellin r num" type="number" step={0.125} style={{ width: 100 }} value={move} onChange={(e) => setMove(+e.target.value)} /></label>
          <label style={{ flex: "1 1 260px" }}>Note<input className="cellin" style={{ width: "100%" }} value={note} placeholder="e.g. 10-yr Treasury up 8 bps" onChange={(e) => setNote(e.target.value)} /></label>
          <button className="btn primary" onClick={() => { update((x) => publishSheet(x, move, note, new Date())); setNote(""); setMsg(`Published a new sheet with a ${move >= 0 ? "+" : ""}${move.toFixed(3)} market move.`); }}>Publish sheet</button>
        </div>
        {c.sheet.history.length > 0 && (
          <div className="tw" style={{ marginTop: 12 }}><table className="dtable"><thead><tr><th>Earlier sheets</th><th>Effective</th><th className="r">Move</th><th>Note</th></tr></thead><tbody>
            {c.sheet.history.map((h) => <tr key={h.id}><td className="mono">{h.id}</td><td>{new Date(h.effective).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td><td className="r num">{h.move.toFixed(3)}</td><td>{h.note}</td></tr>)}
          </tbody></table></div>
        )}
      </div>
      <div className="panel"><h3>Base prices (30-day)</h3>
        <div className="kv" style={{ marginBottom: 10 }}>
          <label>Product<select value={pid} onChange={(e) => setPid(e.target.value)}>{PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <button className="btn" onClick={download}>Export all products (CSV)</button>
          <button className="btn" onClick={() => file.current?.click()}>Import CSV</button>
          <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
            const r = importCsv(c, await f.text());
            if (r.products.length) update(() => r.config);
            setMsg(r.products.length ? `Imported ${r.rows} prices for ${r.products.length} products.${r.bad.length ? ` Skipped lines ${r.bad.slice(0, 8).join(", ")}${r.bad.length > 8 ? "…" : ""}.` : ""}` : "Nothing imported. Use the exported file's columns: product_id, product_name, rate, price_30day.");
          }} />
        </div>
        <div className="tw" style={{ maxHeight: 520, overflowY: "auto" }}><table className="dtable"><thead><tr><th>Rate</th><th className="r">Base price</th><th className="r">With market move</th></tr></thead><tbody>
          {(c.prices[pid] ?? []).map(([rate, price]) => (
            <tr key={rate}><td className="num">{rate.toFixed(3)}%</td>
              <td className="r"><Num label={`Price at ${rate.toFixed(3)}%`} value={price} step={0.001} onSave={(v) => { if (v != null) { update((x) => setPrice(x, pid, rate, v)); setMsg(`Price at ${rate.toFixed(3)}% saved.`); } }} /></td>
              <td className="r num">{(price + (c.sheet.move || 0)).toFixed(3)}</td></tr>
          ))}
        </tbody></table></div>
      </div>
    </>
  );
}

