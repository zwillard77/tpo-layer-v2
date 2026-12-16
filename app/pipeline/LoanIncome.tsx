"use client";

import { useMemo, useState } from "react";
import type { IncomeLoanType, IncomeRecord, Loan } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import type { Ctx } from "@/lib/domain/pipeline";
import { fmt, toDate } from "@/lib/domain/calendar";
import { current } from "@/lib/domain/docs";
import { urlaNumbers } from "@/lib/domain/urla";
import { S, closedOut } from "@/lib/domain/stages";
import { saveFile } from "@/lib/los/docStore";
import { Engine, LOAN_TYPES, defaultLoanType, exportFindingsPdf, exportMgic, incomeDocs, runIncomeCalculator, type CalcLine, type CalcOut } from "@/lib/income/run";
import { CAT_LABEL } from "@/lib/income/redact.js";
import { sampleReader } from "@/lib/income/reader";

type Act = (a: LoanAction) => boolean;
const F = (n: number) => Engine.fmt(n);
const when = (iso: string) => { const [d, t] = iso.split("T"), [h, m] = (t ?? "0:0").split(":").map(Number); return `${fmt(toDate(d))}, ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const LABELS = CAT_LABEL as Record<string, string>;

function download(blob: Blob, name: string) {
  const u = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}

export function incomeBadge(l: Loan): { text: string; cls: string } | null {
  if (!l.income || l.stage >= S.FUNDED || closedOut(l)) return null;
  const c = Engine.compute({ ...l.income.state, loanType: l.income.loanType });
  return c.stops ? { text: String(c.stops), cls: "late" } : c.flags ? { text: "!", cls: "warn" } : null;
}

export default function LoanIncome({ loan: l, act, go }: { loan: Loan; ctx: Ctx; act: Act; go: (tab: string) => void }) {
  const docs = incomeDocs(l), rec = l.income;
  const [pick, setPick] = useState<Set<string> | null>(null);
  const chosen = pick ?? new Set(docs.map((d) => d.id));
  const [loanType, setLoanType] = useState<IncomeLoanType>(rec?.loanType ?? defaultLoanType(l));
  const [busy, setBusy] = useState<{ t: string; f: number } | null>(null), [err, setErr] = useState(""), [exp, setExp] = useState("");
  const editable = l.stage < S.FUNDED && !closedOut(l);

  const run = async () => {
    setErr(""); setBusy({ t: "Starting…", f: 0 });
    try {
      const sel = docs.filter((d) => chosen.has(d.id));
      const r = await runIncomeCalculator(l, sel, { loanType, status: (t, f) => setBusy((b) => ({ t, f: f ?? b?.f ?? 0 })) });
      let redactedKey: string | undefined;
      if (r.redactedPdf) {
        const file = new File([r.redactedPdf], `Redacted income documents ${l.id}.pdf`, { type: "application/pdf" });
        const meta = await saveFile(l.id, file);
        if (act({ type: "addDoc", folder: "Income and employment", name: `Redacted income documents (${r.redactedPages} pages)`, file: meta })) redactedKey = meta.key;
      }
      act({ type: "saveIncomeCalc", record: { ...r.record, redactedDocId: redactedKey } });
    } catch (e) {
      console.error(e);
      setErr("The income calculator stopped before it finished. Try again; if a document is damaged or password-protected, leave it out.");
    }
    setBusy(null);
  };

  const redactedDoc = rec?.redactedDocId ? l.docs.find((d) => current(d).key === rec.redactedDocId) : undefined;
  const changed = rec ? docs.some((d) => !rec.sources.includes(d.id) || current(d).at > rec.at) : false;

  return (
    <>
      <div className="sectitle">Income calculator <span>Redact, read, calculate</span></div>
      <p className="savenote">One button runs the loan&apos;s income documents through the <b>PII redactor</b> (SSNs, names, addresses, EINs, account and ID numbers, phone, email, dates of birth; W-2 box 5 and box 12 stay visible), reads the figures from the <b>redacted copy only</b>, and calculates qualifying income with the <b>Income Calculator</b> rules for the loan type. <b>Sandbox:</b> {sampleReader.label.toLowerCase()}; other documents are listed as unread.</p>

      <div className="panel"><h3>Documents to run</h3>
        {docs.length ? (
          <ul className="incdocs">
            {docs.map((d) => <li key={d.id}><label><input type="checkbox" checked={chosen.has(d.id)} disabled={!!busy} onChange={(e) => { const s = new Set(chosen); if (e.target.checked) s.add(d.id); else s.delete(d.id); setPick(s); }} />
              <span><b>{d.name}</b><span className="muted small">{current(d).fileName} · {when(current(d).at)}</span></span></label></li>)}
          </ul>
        ) : <p className="muted">No documents in Income and employment yet. Upload pay stubs, W-2s or VOEs in <button className="lnk" onClick={() => go("documents")}>Documents</button>.</p>}
        <div className="incrun">
          <div className="segs" role="group" aria-label="Loan type">
            {LOAN_TYPES.map((t) => <button key={t} className="segb" aria-pressed={loanType === t} disabled={!!busy} onClick={() => { setLoanType(t); if (rec && rec.loanType !== t) act({ type: "updateIncomeCalc", loanType: t }); }}>{t}</button>)}
          </div>
          {editable && <button className="btn primary" disabled={!!busy || !chosen.size} onClick={run}>{busy ? "Running…" : rec ? "Run income calculator again" : "Run income calculator"}</button>}
        </div>
        {busy && <div className="incprog" role="status"><div className="bar"><i style={{ width: `${Math.round(busy.f * 100)}%` }} /></div><span>{busy.t}</span></div>}
        {err && <p className="ferr">{err}</p>}
        {rec && changed && !busy && <div className="tolbar warn" style={{ marginTop: 10 }}><span className="dot no">!</span><div><b>Income documents changed since the last run</b><span>Run the calculator again to include them.</span></div></div>}
      </div>

      {rec && <Results l={l} rec={rec} act={act} go={go} editable={editable} redactedDoc={!!redactedDoc} exp={exp} setExp={setExp} />}
    </>
  );
}

function Results({ l, rec, act, go, editable, redactedDoc, exp, setExp }: { l: Loan; rec: IncomeRecord; act: Act; go: (t: string) => void; editable: boolean; redactedDoc: boolean; exp: string; setExp: (s: string) => void }) {
  const state = useMemo(() => ({ ...rec.state, loanType: rec.loanType }), [rec]);
  const c: CalcOut = useMemo(() => Engine.compute(state), [state]);
  const all = useMemo(() => LOAN_TYPES.map((t) => [t, Engine.compute(state, t).total] as const), [state]);
  const mx = Math.max(1, ...all.map(([, v]) => v));
  const stated = urlaNumbers(l).income, diff = c.total - stated;
  const red = Object.entries(rec.redaction.counts), redN = red.reduce((s, [, n]) => s + n, 0);
  const L = Engine.LOANS[rec.loanType];

  const doExport = async (kind: "mgic" | "pdf") => {
    setExp(kind === "mgic" ? "Building the MGIC worksheet…" : "Building the findings PDF…");
    try {
      if (kind === "mgic") { const r = await exportMgic(l, rec); download(r.blob, r.name); setExp(`Downloaded ${r.name}.${r.warnings.length ? " " + r.warnings.join(" ") : ""}`); }
      else {
        const r = await exportFindingsPdf(l, rec); download(r.blob, r.name);
        const meta = await saveFile(l.id, new File([r.blob], r.name, { type: "application/pdf" }));
        act({ type: "addDoc", folder: "Underwriting", name: `Income findings (${rec.loanType}, ${rec.at.slice(0, 10)})`, file: meta });
        setExp(`Downloaded ${r.name} and saved a copy in Documents under Underwriting.`);
      }
    } catch (e) { console.error(e); setExp("The export didn't finish. Try again."); }
  };

  return (
    <>
      <div className="statgrid">
        <div className="stat good"><small>Qualifying income</small><b className="num big">{F(c.total)}</b><span>per month · {L.name} rules</span></div>
        <div className={`stat ${Math.abs(diff) > stated * 0.05 ? "soon" : ""}`}><small>1003 income</small><b className="num">{F(stated)}</b><span>{stated ? `${diff >= 0 ? "+" : "−"}${F(Math.abs(diff))} calculated vs 1003${Math.abs(diff) > stated * 0.05 ? ": update section 1e or explain" : ""}` : "No income on the 1003"}</span></div>
        <div className={`stat ${c.stops ? "risk" : c.flags ? "soon" : "good"}`}><small>Findings</small><b>{c.stops ? `${c.stops} not counted` : c.flags ? `${c.flags} to check` : "Clean"}</b><span>{c.stops ? "Income lines that can't be used as is" : c.flags ? "Items to document or confirm" : "No flags"}</span></div>
        <div className="stat"><small>Redacted</small><b className="num">{redN} items</b><span>{rec.redaction.pages} pages{rec.redaction.ocrUsed ? `, ${rec.redaction.ocrUsed} read by OCR` : ""} · {redactedDoc ? <button className="lnk" onClick={() => go("documents")}>Redacted PDF in Documents</button> : "PDF not saved"}</span></div>
      </div>
      {rec.redaction.ocrFailed && <div className="tolbar bad"><span className="dot no">!</span><div><b>OCR couldn&apos;t start</b><span>Scanned pages and photos were blacked out completely and couldn&apos;t be read.</span></div></div>}
      {red.length > 0 && <div className="redchips">{red.map(([k, n]) => <span key={k} className="chip">{LABELS[k] ?? (k === "unreadable" ? "Unreadable page (blacked out)" : k)} <b>{n}</b></span>)}</div>}

      {c.jobs.map((jc, i) => (
        <div key={i} className="panel incjob"><h3>{jc.job.borrower || "Borrower"} — {jc.job.employer || "Employer"}<span className="muted small"> · YTD {jc.job.ytdFrom || "?"} to {jc.job.ytdThrough || "?"}</span><b className="num inctot">{F(jc.total)}/mo</b></h3>
          <div className="tw"><table className="dtable"><thead><tr><th>Income</th><th>Earnings history</th><th>Method and guideline</th><th className="r">Monthly</th></tr></thead><tbody>
            {jc.lines.filter((x) => !x.empty).map((x) => <LineRow key={x.kind} x={x} />)}
          </tbody></table></div>
          {jc.lines.filter((x) => !x.empty && x.flags.length).map((x) => (
            <ul key={x.kind} className="incflags">{x.flags.map((f, k) => <li key={k} className={f.lv}><b>{f.lv === "stop" ? "Not counted" : f.lv === "warn" ? "Check" : "Note"}</b> {x.label}: {f.t}</li>)}</ul>
          ))}
          {editable && jc.lines.filter((x) => !x.empty && x.kind !== "base").map((x) => {
            const sec = x.kind as "ot" | "bonus" | "comm" | "other", s = jc.job[sec], conv = rec.loanType === "FNMA" || rec.loanType === "FHLMC", gov = rec.loanType === "FHA" || rec.loanType === "VA";
            const showStab = conv && (x.declining || s.stabilized), showJust = gov && ((x.history ?? 99) < 24 || s.justified);
            if (!showStab && !showJust) return null;
            return <div key={sec} className="inctoggles">
              {showStab && <label><input type="checkbox" checked={!!s.stabilized} onChange={(e) => act({ type: "updateIncomeCalc", toggle: { job: i, sec, key: "stabilized", value: e.target.checked } })} /> {x.label}: decline has stabilized (documented)</label>}
              {showJust && <label><input type="checkbox" checked={!!s.justified} onChange={(e) => act({ type: "updateIncomeCalc", toggle: { job: i, sec, key: "justified", value: e.target.checked } })} /> {x.label}: exception documented</label>}
            </div>;
          })}
        </div>
      ))}
      {!c.jobs.length && <div className="tolbar warn"><span className="dot no">!</span><div><b>No income could be read</b><span>None of the documents were in a layout the sample reader knows.</span></div></div>}

      <div className="panel"><h3>Same file under each program</h3>
        <div className="progcmp">{all.map(([t, v]) => <div key={t} className={t === rec.loanType ? "on" : ""}><span>{t}</span><span className="bar"><i style={{ width: `${(v / mx) * 100}%` }} /></span><span className="num">{F(v)}</span></div>)}</div>
      </div>

      <div className="panel"><h3>What was read</h3>
        <ul className="inclog">{rec.log.map((t, i) => <li key={i}>{t}</li>)}</ul>
        {(rec.warnings.length > 0 || rec.unread.length > 0) && <ul className="incflags">{rec.warnings.map((t, i) => <li key={"w" + i} className="warn"><b>Check</b> {t}</li>)}{rec.unread.map((u, i) => <li key={"u" + i} className="info"><b>Unread</b> {u.name}: {u.why}</li>)}</ul>}
        <p className="savenote" style={{ marginTop: 8 }}>Run {when(rec.at)} by {rec.by === "You" ? "Broker" : rec.by} on {rec.sources.length} document{rec.sources.length === 1 ? "" : "s"}. Borrower names come from the 1003, matched by employer, because the redacted documents no longer show them.</p>
      </div>

      <div className="panel"><h3>Rules applied: {L.guide}</h3>
        <dl className="incrules">{Engine.RULES[rec.loanType].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </div>

      <div className="panel"><h3>Notes and export</h3>
        <textarea className="ddesc" rows={3} key={rec.state.notes} defaultValue={rec.state.notes} disabled={!editable} placeholder="Underwriter notes for the worksheet" aria-label="Income notes"
          onBlur={(e) => { if (e.target.value !== rec.state.notes) act({ type: "updateIncomeCalc", notes: e.target.value }); }} />
        <div className="actions" style={{ marginTop: 10 }}>
          <button className="btn primary" onClick={() => doExport("mgic")}>Export MGIC income worksheet (.xlsm)</button>
          <button className="btn" onClick={() => doExport("pdf")}>Export findings PDF</button>
        </div>
        {exp && <p className="savenote" role="status">{exp}</p>}
        <p className="savenote">The worksheet is MGIC&apos;s Income Calculation Worksheet with the figures, the periods used and the method for each line filled in. The findings PDF lists every line, flag and document finding, and is also saved in Documents.</p>
      </div>
    </>
  );
}

function LineRow({ x }: { x: CalcLine }) {
  const hist = x.periods?.filter((p) => p.amt).map((p) => `${p.label}: ${F(p.amt)}${p.key === "YTD" ? ` (${p.months} mo)` : ""}`) ?? [];
  const stop = x.flags.some((f) => f.lv === "stop");
  return (
    <tr className={stop ? "incstop" : ""}>
      <td><b>{x.label}</b></td>
      <td className="small">{hist.map((h) => <div key={h}>{h}</div>)}</td>
      <td className="small">{x.method}<div className="muted">{x.cite}{x.used.length && x.used[0] !== "RATE" ? ` · used: ${x.used.map((k) => ({ YTD: "YTD", PY1: "prior year 1", PY2: "prior year 2" } as Record<string, string>)[k]).join(", ")}` : ""}</div></td>
      <td className="r num"><b>{F(x.monthly)}</b></td>
    </tr>
  );
}
