"use client";

import { useMemo, useState } from "react";
import type { FeeSection, FeeTol, FeePayer, Loan, LoanFee } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import type { Ctx } from "@/lib/domain/pipeline";
import { S, closedOut } from "@/lib/domain/stages";
import { plural } from "@/lib/domain/calendar";
import {
  ALL_PROVIDERS, FEE_CATALOG, PAYERS, PROV, SECNAME, SECTIONS, SEC_TOL, catalogAmount, disclosed, feeFromCatalog, feeTotals, offList, tolOf, tolerance, writtenList,
} from "@/lib/domain/fees";
import { defaultConfig } from "@/lib/pricing/config";
import { brokerComp } from "@/lib/compliance/compliance";
import SmartFeesPanel, { OverrideWarnings } from "./SmartFeesPanel";
import { overrideAlerts } from "@/lib/fees/smartfees";

type Act = (a: LoanAction) => boolean;
const usd2 = (n: number) => { const v = Math.abs(n); return (n < 0 ? "-$" : "$") + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); };
const parseAmt = (s: string) => { const neg = /^\s*-/.test(s), v = Number(s.replace(/[^0-9.]/g, "")); return s.trim() === "" || !isFinite(v) ? NaN : neg ? -v : v; };

export const feesEditable = (l: Loan) => l.stage < S.FUNDED;

export function feesBadge(l: Loan, ctx: Ctx): { text: string; cls: string } | null {
  if (!disclosed(l) || closedOut(l)) return null;
  if (overrideAlerts(l).some((x) => !x.redisclosure)) return { text: "!", cls: "late" };
  return tolerance(l, writtenList(ctx.settings.approvedTitleCompanies)).total > 0 ? { text: "!", cls: "late" } : null;
}

const TolChip = ({ t }: { t: FeeTol }) => <span className={`tolc ${t === "0%" ? "z" : t === "10%" ? "t" : "n"}`}>{t}</span>;

export default function LoanFees({ loan: l, ctx, act, go }: { loan: Loan; ctx: Ctx; act: Act; go: (tab: string) => void }) {
  const list = useMemo(() => writtenList(ctx.settings.approvedTitleCompanies), [ctx.settings.approvedTitleCompanies]);
  const [adding, setAdding] = useState<"" | "list" | "custom">("");
  const edit = feesEditable(l), dis = disclosed(l), t = tolerance(l, list), tot = feeTotals(l);
  const cfg = ctx.pricing ?? defaultConfig(ctx.now.day), bc = brokerComp(l, cfg), bpc = bc.kind === "BPC" ? bc.dollars : 0;

  return (
    <>
      <div className="sectitle">Fees <span>Closing costs and tolerance</span></div>
      <p className="savenote">{dis ? "The Loan Estimate has gone out, so each fee is compared with what was disclosed." : "Estimates. The loan hasn't been disclosed yet, so changes here update the estimate."} Sample figures and providers.
        {!edit && " The loan has funded, so fees are read only."}</p>

      {dis && (
        <div className={`tolbar ${t.total ? "bad" : "ok"}`}><span className={`dot ${t.total ? "no" : "ok"}`}>{t.total ? "✕" : "✓"}</span>
          <div><b>{t.total ? `Tolerance cure needed: ${usd2(t.total)}` : "Within tolerance"}</b>
            <span>0% bucket: {t.zero ? `${usd2(t.zero)} over (${t.zeroItems.map((z) => `${z.name} +${usd2(z.over)}`).join(", ")})` : "no increases"} · 10% bucket: {usd2(t.tenCur)} vs {usd2(t.tenLE)} disclosed (limit {usd2(t.tenLimit)}){t.ten ? `, ${usd2(t.ten)} over` : ""}.
              {t.total ? " Cure at closing with a lender credit, or redisclose if there's a valid change of circumstance." : ""}</span></div></div>
      )}

      <OverrideWarnings loan={l} go={go} />
      <SmartFeesPanel loan={l} list={list} act={act} edit={edit} partner={ctx.partner} />

      <div className="factions">
        {edit && !adding && <><button className="btn primary" onClick={() => setAdding("list")}>Add fee</button><button className="btn" onClick={() => setAdding("custom")}>Add custom fee</button></>}
        <span>{plural(l.fees.length, "fee")} · borrower pays {usd2(tot.borrower + bpc)}{tot.seller ? ` · seller pays ${usd2(tot.seller)}` : ""}</span>
      </div>
      {adding === "list" && <CatalogPicker l={l} act={act} close={() => setAdding("")} custom={() => setAdding("custom")} />}
      {adding === "custom" && <CustomFee act={act} close={() => setAdding("")} />}

      <datalist id="prov-all">{ALL_PROVIDERS.map((p) => <option key={p} value={p} />)}</datalist>
      {Object.entries(PROV).map(([k, ps]) => <datalist key={k} id={`prov-${k}`}>{ps.map((p) => <option key={p} value={p} />)}</datalist>)}

      <div className="tw"><table className="dtable edit fees">
        <colgroup><col style={{ width: "22%" }} /><col style={{ width: "20%" }} /><col style={{ width: "11%" }} /><col style={{ width: "7%" }} /><col style={{ width: "10%" }} /><col style={{ width: "11%" }} /><col style={{ width: "8%" }} /><col style={{ width: "7%" }} /><col style={{ width: "5%" }} /></colgroup>
        <thead><tr><th>Fee</th><th>Service provider</th><th>Paid by</th><th title="Provider is an affiliate of the lender or broker">Affiliate</th><th className="r">Loan Estimate</th><th className="r">Current</th><th className="r">Change</th><th>Tolerance</th><th><span className="vh">Remove</span></th></tr></thead>
        <tbody>
          {SECTIONS.filter((s) => l.fees.some((f) => f.sec === s) || (s === "A" && bpc)).flatMap((s) => [
            <tr key={s} className="grp"><td colSpan={9}><span>{SECNAME[s]}</span><span className="gsum num">{usd2(tot.bySec[s] + (s === "A" ? bpc : 0))}</span></td></tr>,
            ...(s === "A" && bpc ? [<tr key="bpc" className="derived"><td>Broker compensation, borrower-paid ({bc.pct.toFixed(3)}%)<span className="fnote">Set in <button className="lnk" onClick={() => go("pricing")}>Pricing</button></span></td>
              <td className="muted small">{ctx.partner.name}</td><td className="muted small">Borrower</td><td><span className="muted">—</span></td><td className="r num muted">—</td><td className="r num">{usd2(bpc)}</td><td /><td><TolChip t="0%" /></td><td /></tr>] : []),
            ...l.fees.filter((f) => f.sec === s).map((f) => <FeeRow key={f.id} f={f} act={act} edit={edit} dis={dis} list={list} />),
          ])}
          <tr className="tot"><td colSpan={4}>Total closing costs</td><td className="r num">{dis ? usd2(tot.le) : "—"}</td><td className="r num">{usd2(tot.all + bpc)}</td><td className="r num">{dis && tot.all - tot.le ? (tot.all > tot.le ? "+" : "") + usd2(tot.all - tot.le) : ""}</td><td colSpan={2} /></tr>
        </tbody>
      </table></div>
      <p className="savenote">0% tolerance: fees paid to the lender or broker, services the borrower can&apos;t shop for, and transfer taxes. 10%: recording fees and shoppable services from a provider on the lender&apos;s written list. No limit: prepaids, escrows, Section H, and shoppable services from a provider the borrower found on their own. Only borrower-paid fees count toward tolerance. Lender fees and affiliate fees also count in <button className="lnk" onClick={() => go("compliance")}>points and fees</button>.</p>
    </>
  );
}

function FeeRow({ f, act, edit, dis, list }: { f: LoanFee; act: Act; edit: boolean; dis: boolean; list: Set<string> }) {
  const d = f.amount - (f.le ?? 0), tol = tolOf(f, list), bad = dis && f.paidBy === "Borrower" && d > 0 && tol === "0%";
  const save = (field: "name" | "provider", v: string) => { if (v.trim() !== f[field]) act({ type: "setFee", id: f.id, field, value: v }); };
  return (
    <tr className={f.le == null && dis ? "added" : ""}>
      <td><input className="cellin" key={f.name} defaultValue={f.name} readOnly={!edit} aria-label="Fee name" onBlur={(e) => save("name", e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
        {f.custom ? <span className="fnote">Custom fee</span> : f.le == null && dis ? <span className="fnote">Added, not on Loan Estimate</span> : null}</td>
      <td><input className="cellin prov" list={`prov-${PROV[f.cat] ? f.cat : "all"}`} key={f.provider} defaultValue={f.provider} readOnly={!edit} placeholder="Pick or type a provider" aria-label={`Service provider for ${f.name}`}
          onBlur={(e) => save("provider", e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
        {offList(f, list) ? <span className="fnote warnt">Not on the written provider list: no tolerance limit</span> : f.sec === "C" && f.tol === "10%" ? <span className="fnote okt">On the written provider list</span> : null}</td>
      <td><select className="cellin" value={f.paidBy} disabled={!edit} aria-label={`${f.name} paid by`} onChange={(e) => act({ type: "setFee", id: f.id, field: "paidBy", value: e.target.value as FeePayer })}>
        {PAYERS.map((o) => <option key={o}>{o}</option>)}</select></td>
      <td>{["B", "C", "H"].includes(f.sec) ? <input type="checkbox" checked={f.affiliate} disabled={!edit} aria-label={`${f.name} provider is an affiliate`} onChange={(e) => act({ type: "setFee", id: f.id, field: "affiliate", value: e.target.checked })} /> : <span className="muted">—</span>}</td>
      <td className="r num">{dis ? (f.le == null ? "—" : usd2(f.le)) : "—"}</td>
      <td className="r"><span className="moneywrap"><span className="pre">$</span><input className="cellin r num" style={{ paddingLeft: 18 }} key={f.amount} defaultValue={f.amount.toFixed(2)} readOnly={!edit} inputMode="decimal" aria-label={`${f.name} amount`}
        onBlur={(e) => { const v = parseAmt(e.target.value); if (isNaN(v)) { e.target.value = f.amount.toFixed(2); return; } if (v !== f.amount && !act({ type: "setFee", id: f.id, field: "amount", value: v })) e.target.value = f.amount.toFixed(2); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} /></span></td>
      <td className={`r num ${bad ? "neg" : d > 0 ? "warnc" : d < 0 ? "pos" : ""}`}>{dis && Math.abs(d) >= 0.005 ? (d > 0 ? "+" : "") + usd2(d) : ""}</td>
      <td><TolChip t={tol} /></td>
      <td className="r">{edit && <button className="xbtn" aria-label={`Remove ${f.name}`} title="Remove fee" onClick={() => act({ type: "removeFee", id: f.id })}>✕</button>}</td>
    </tr>
  );
}

function CatalogPicker({ l, act, close, custom }: { l: Loan; act: Act; close: () => void; custom: () => void }) {
  const [q, setQ] = useState(""), have = new Set(l.fees.map((f) => f.name));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = FEE_CATALOG.filter((c) => words.every((w) => (c.name + " " + SECNAME[c.sec]).toLowerCase().includes(w)));
  return (
    <div className="fadd">
      <div className="fadd-h"><b>Add a fee</b><button className="btn sm" onClick={close}>Close</button></div>
      <input className="fsearch" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${FEE_CATALOG.length} fees, for example title, recording, appraisal`} aria-label="Search fees" />
      <div className="fcat">
        {SECTIONS.map((s) => { const fs = hits.filter((c) => c.sec === s); return fs.length ? (
          <div className="fgroup" key={s}><h5>{SECNAME[s]}</h5>
            {fs.map((c) => <button key={c.name} className="fitem" onClick={() => { const f = feeFromCatalog(l, c.name); if (f && act({ type: "addFee", fee: f })) close(); }}>
              <span>{c.name}{have.has(c.name) && <em> already on loan</em>}</span><span className="num">{usd2(catalogAmount(l, c))}</span></button>)}
          </div>) : null; })}
        {!hits.length && <p className="muted">No fees match. Add it as a custom fee.</p>}
      </div>
      <div className="fadd-f"><span>Can&apos;t find it?</span><button className="btn" onClick={custom}>Add a custom fee</button></div>
    </div>
  );
}

function CustomFee({ act, close }: { act: Act; close: () => void }) {
  const [sec, setSec] = useState<FeeSection>("C"), [tol, setTol] = useState<FeeTol>("10%");
  const [name, setName] = useState(""), [amt, setAmt] = useState(""), [prov, setProv] = useState(""), [paid, setPaid] = useState<FeePayer>("Borrower");
  const [err, setErr] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseAmt(amt);
    if (!name.trim()) return setErr("Enter a fee name.");
    if (isNaN(amount)) return setErr("Enter an amount.");
    if (act({ type: "addFee", fee: { sec, name, amount, provider: prov, paidBy: paid, affiliate: false, cat: "other", tol, custom: true } })) close();
  };
  return (
    <form className="fadd" onSubmit={submit}>
      <div className="fadd-h"><b>Add a custom fee</b><button type="button" className="btn sm" onClick={close}>Cancel</button></div>
      <div className="form">
        <label className="fld wide"><span>Fee name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Type the fee name" autoComplete="off" /></label>
        <label className="fld"><span>Section</span><select value={sec} onChange={(e) => { const s = e.target.value as FeeSection; setSec(s); setTol(SEC_TOL[s]); }}>{SECTIONS.map((s) => <option key={s} value={s}>{SECNAME[s]}</option>)}</select></label>
        <label className="fld"><span>Amount ($)</span><input value={amt} onChange={(e) => setAmt(e.target.value)} inputMode="decimal" placeholder="0.00" /></label>
        <label className="fld wide"><span>Service provider</span><input list="prov-all" value={prov} onChange={(e) => setProv(e.target.value)} placeholder="Pick or type a provider" autoComplete="off" /></label>
        <label className="fld"><span>Paid by</span><select value={paid} onChange={(e) => setPaid(e.target.value as FeePayer)}>{PAYERS.map((p) => <option key={p}>{p}</option>)}</select></label>
        <label className="fld"><span>Tolerance</span><select value={tol} onChange={(e) => setTol(e.target.value as FeeTol)}><option>0%</option><option>10%</option><option>No limit</option></select></label>
      </div>
      {err && <p className="ferr">{err}</p>}
      <div className="fadd-f"><span>Tolerance follows the section you pick. Change it only if your compliance team says so.</span><button className="btn primary" type="submit">Add fee</button></div>
    </form>
  );
}
