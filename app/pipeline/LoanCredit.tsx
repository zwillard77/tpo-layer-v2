"use client";

import { useState } from "react";
import type { Loan } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import type { Ctx } from "@/lib/domain/pipeline";
import { fmt, fmtW, rel, toDate } from "@/lib/domain/calendar";
import { S, closedOut } from "@/lib/domain/stages";
import { BUREAUS, CREDIT_LIFE_DAYS, VENDORS, creditStatus, expiresOn, middle, refProblem, repScore } from "@/lib/domain/credit";

type Act = (a: LoanAction) => boolean;
const when = (iso: string) => fmt(toDate(iso.slice(0, 10)));

export function creditBadge(l: Loan, ctx: Ctx): { text: string; cls: string } | null {
  if (l.stage >= S.FUNDED || closedOut(l)) return null;
  const s = creditStatus(l, ctx.now.day);
  return s.level === "none" || s.level === "bad" ? { text: "!", cls: "late" } : s.level === "soon" ? { text: "!", cls: "warn" } : null;
}

export default function LoanCredit({ loan: l, ctx, act, go }: { loan: Loan; ctx: Ctx; act: Act; go: (tab: string) => void }) {
  const s = creditStatus(l, ctx.now.day), r = s.report;
  const [vendor, setVendor] = useState(VENDORS[0]), [ref, setRef] = useState(""), [err, setErr] = useState("");
  const [newVendor, setNewVendor] = useState(r?.vendor ?? VENDORS[0]), [confirmNew, setConfirmNew] = useState(false);
  const editable = l.stage < S.FUNDED && !closedOut(l);
  const reps = r ? r.borrowers.map((b) => middle(BUREAUS.map((k) => b.scores[k]))) : [];
  const rep = r ? repScore(r) : null;

  const reissue = (e: React.FormEvent) => {
    e.preventDefault();
    const p = refProblem(ref); if (p) return setErr(p);
    setErr("");
    if (act({ type: "reissueCredit", vendor, reference: ref })) setRef("");
  };

  return (
    <>
      <div className="sectitle">Credit <span>Tri-merge credit report</span></div>
      <p className="savenote"><b>Sandbox:</b> no credit agency is contacted. Reports and scores are made up from the reference number. Never enter a real report number.</p>

      {!r ? <div className="tolbar bad"><span className="dot no">!</span><div><b>No credit report on this loan</b><span>Reissue the report you pulled, or order a new one below.</span></div></div> : (
        <>
          <div className="statgrid">
            <div className="stat good"><small>Representative score</small><b className="num big">{rep ?? "—"}</b><span>Lowest middle score{r.borrowers.length > 1 ? " of all borrowers" : ""}. Used by pricing and AUS.</span></div>
            <div className="stat"><small>Current report</small><b className="mono">{r.id}</b><span>{r.kind === "Reissue" ? "Reissued" : r.kind === "New pull" ? "New pull" : "Original"} · {r.vendor}</span></div>
            <div className={`stat ${s.level === "bad" ? "risk" : s.level === "soon" ? "soon" : "good"}`}><small>Report expires</small><b>{fmtW(toDate(s.expires!))}</b>
              <span>{s.expired ? "Expired. Reissue or order a new report." : s.beforeClosing ? `Expires before closing on ${fmt(toDate(l.closing!))}. Order a new report.` : `${CREDIT_LIFE_DAYS} days from the ${fmt(toDate(r.pulled))} pull · ${rel(s.daysLeft)}`}</span></div>
            <div className={`stat ${r.inquiries90 ? "soon" : ""}`}><small>Inquiries, last 90 days</small><b className="num">{r.inquiries90}</b><span>{r.inquiries90 ? "Letter of explanation needed" : "None"}</span></div>
          </div>

          <div className="panel"><h3>Scores</h3>
            <div className="tw"><table className="dtable"><thead><tr><th>Borrower</th>{BUREAUS.map((b) => <th key={b} className="r">{b}</th>)}<th className="r">Middle</th></tr></thead><tbody>
              {r.borrowers.map((b, i) => <tr key={i} className={reps[i] === rep ? "picked" : ""}><td>{b.name}{reps[i] === rep && <span className="tagc" style={{ marginLeft: 8 }}>Representative</span>}</td>
                {BUREAUS.map((k) => <td key={k} className="r num">{b.scores[k] ?? "—"}</td>)}<td className="r num"><b>{reps[i] ?? "—"}</b></td></tr>)}
            </tbody></table></div>
            <div className="statgrid" style={{ marginTop: 12 }}>
              <div className={`stat ${r.utilization > 40 ? "soon" : ""}`}><small>Revolving utilization</small><b className="num">{r.utilization}%</b></div>
              <div className={`stat ${r.lates12 ? "risk" : ""}`}><small>Mortgage lates, 12 months</small><b className="num">{r.lates12 ? `${r.lates12}x30` : "0x30"}</b></div>
              <div className="stat"><small>Public records</small><b>{r.publicRecords ? r.publicRecords : "None"}</b></div>
              <div className="stat"><small>Tradelines</small><b className="num">{r.tradelines}</b><span>Debts belong on the 1003, <button className="lnk" onClick={() => go("s2")}>section 2c</button></span></div>
            </div>
          </div>
        </>
      )}

      {editable && (
        <div className="panel"><h3>Reissue a credit report</h3>
          <p className="savenote" style={{ margin: "0 0 10px" }}>Already pulled credit with your own agency? Reissue that report to this loan with the agency and the report&apos;s reference number. It isn&apos;t a new hard inquiry, and it keeps the original pull date.</p>
          <form className="form" onSubmit={reissue}>
            <label className="fld"><span>Credit agency</span><select value={vendor} onChange={(e) => setVendor(e.target.value)} aria-label="Credit agency">{VENDORS.map((v) => <option key={v}>{v}</option>)}</select></label>
            <label className="fld"><span>Report reference number</span><input value={ref} onChange={(e) => { setRef(e.target.value); setErr(""); }} placeholder="For example 4R7Q92KD" autoComplete="off" aria-label="Report reference number" /></label>
            <div className="fld" style={{ alignSelf: "end" }}><button className="btn primary" type="submit" disabled={!ref.trim()}>Reissue report</button></div>
          </form>
          {err && <p className="ferr">{err}</p>}

          <div className="ordernew">
            <div><b>Need a fresh report?</b><span>Orders a new tri-merge from all three bureaus today. This is a hard inquiry on the borrower&apos;s credit.</span></div>
            {!confirmNew ? <button className="btn" onClick={() => setConfirmNew(true)}>Order new report</button> : (
              <div className="actions">
                <select className="cellin bordered" value={newVendor} onChange={(e) => setNewVendor(e.target.value)} aria-label="Agency for the new report">{VENDORS.map((v) => <option key={v}>{v}</option>)}</select>
                <button className="btn" onClick={() => setConfirmNew(false)}>Cancel</button>
                <button className="btn primary" onClick={() => { if (act({ type: "orderCredit", vendor: newVendor })) setConfirmNew(false); }}>Order hard pull</button>
              </div>
            )}
          </div>
        </div>
      )}

      {l.credit.length > 0 && (
        <div className="panel"><h3>Report history</h3>
          <div className="tw"><table className="dtable"><thead><tr><th>Reference</th><th>Type</th><th>Agency</th><th>Pulled</th><th>Expires</th><th>Added</th><th className="r">Score</th></tr></thead><tbody>
            {[...l.credit].reverse().map((x, i) => <tr key={x.id} className={i === 0 ? "picked" : ""}><td className="mono">{x.id}{i === 0 && <span className="tagc" style={{ marginLeft: 8 }}>Current</span>}</td><td>{x.kind}</td><td>{x.vendor}</td>
              <td>{fmt(toDate(x.pulled))}</td><td>{fmt(toDate(expiresOn(x)))}</td><td>{when(x.at)} · {x.by === "You" ? "Broker" : x.by}</td><td className="r num">{repScore(x) ?? "—"}</td></tr>)}
          </tbody></table></div>
          <p className="savenote" style={{ marginTop: 8 }}>Each report is saved in <button className="lnk" onClick={() => go("documents")}>Documents</button> under Credit. A new score reprices a floating loan and means AUS should be run again.</p>
        </div>
      )}
    </>
  );
}
