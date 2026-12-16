"use client";

import type { AusEngine, AusRun, Loan } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import type { Ctx } from "@/lib/domain/pipeline";
import { fmt, toDate } from "@/lib/domain/calendar";
import { ENGINE_NAME, ausFlag, ausInputs, bestEngine, cantRun, latestRun, staleReasons } from "@/lib/domain/aus";
import { S, closedOut } from "@/lib/domain/stages";

type Act = (a: LoanAction) => boolean;
const ENGINES: AusEngine[] = ["DU", "LPA"];
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const when = (iso: string) => { const [d, t] = iso.split("T"), [h, m] = (t ?? "0:0").split(":").map(Number); return `${fmt(toDate(d))}, ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

export function ausBadge(l: Loan): { text: string; cls: string } | null {
  if (l.stage >= S.FUNDED || closedOut(l)) return null;
  const f = ausFlag(l);
  return f === "bad" ? { text: "!", cls: "late" } : f === "warn" ? { text: "!", cls: "warn" } : null;
}

export default function LoanAus({ loan: l, ctx, act, go }: { loan: Loan; ctx: Ctx; act: Act; go: (tab: string) => void }) {
  const why = cantRun(l, ctx.now.day), runs = ENGINES.map((e) => latestRun(l, e)), best = bestEngine(l), now = ausInputs(l);
  const both = runs[0] && runs[1];
  const diffRec = both && runs[0]!.status !== runs[1]!.status;
  const cmp: [string, (r: AusRun) => string][] = [
    ["Recommendation", (r) => r.rec], ["Eligible for purchase", (r) => (r.eligible ? "Yes" : "No")],
    ["Reserves required", (r) => (r.reservesRequired ? `${r.reservesRequired} months` : "None")], ["Appraisal waiver", (r) => (r.valueWaiver ? (r.engine === "DU" ? "Value acceptance offered" : "ACE eligible") : "Appraisal required")],
    ["Conditions", (r) => String(r.findings.length)], ["DTI at run", (r) => pct(r.inputs.dti)], ["Score at run", (r) => String(r.inputs.fico)],
  ];

  return (
    <>
      <div className="sectitle">AUS <span>Dual: DU and LPA</span></div>
      <p className="savenote"><b>Sandbox:</b> these are sample engines that imitate DU and LPA with simple rules, not Fannie Mae or Freddie Mac. The real build submits through Encompass and shows the actual findings.</p>

      <div className="ausbar">
        <div><b>Run automated underwriting</b><span>Runs use the loan as it is now: 1003, credit report {now.creditId || "(none)"}, {pct(now.dti)} DTI, {pct(now.ltv, 2)} LTV, score {now.fico}, {now.reserves.toFixed(1)} months of reserves.</span></div>
        {why ? <span className="ausno">{why}</span> : (
          <div className="actions">
            <button className="btn primary" onClick={() => act({ type: "runAus", engines: ["DU", "LPA"] })}>Run both</button>
            <button className="btn" onClick={() => act({ type: "runAus", engines: ["DU"] })}>Run DU</button>
            <button className="btn" onClick={() => act({ type: "runAus", engines: ["LPA"] })}>Run LPA</button>
          </div>
        )}
      </div>
      {why && /credit/i.test(why) && <p className="savenote"><button className="lnk" onClick={() => go("credit")}>Go to Credit</button></p>}

      {diffRec && <div className="tolbar warn"><span className="dot no">!</span><div><b>DU and LPA disagree</b><span>{runs[0]!.rec} from DU, {runs[1]!.rec} from LPA. Submit with the engine that approved the loan.</span></div></div>}

      <div className="ausgrid">
        {ENGINES.map((e, i) => {
          const r = runs[i], stale = r ? staleReasons(l, r) : [], chosen = l.ausChoice === e;
          return (
            <div key={e} className={`auscard ${r ? r.status : "none"}${chosen ? " chosen" : ""}`}>
              <div className="ach"><b>{ENGINE_NAME[e]}</b>{chosen ? <span className="tagc">Chosen for underwriting</span> : best === e && both ? <span className="tagp">Best result</span> : null}</div>
              {!r ? <p className="muted">Not run yet.</p> : (
                <>
                  <div className={`acrec ${r.status}`}>{r.rec}</div>
                  <div className="acmeta">Case {r.caseId} · submission {r.n} · {when(r.at)} · {r.by === "You" ? "Broker" : r.by}</div>
                  {stale.length > 0 && <div className="acstale"><b>Rerun needed</b><ul>{stale.map((s) => <li key={s}>{s}</li>)}</ul></div>}
                  <div className="acnums">
                    <div><small>DTI</small><b>{pct(r.inputs.dti)}</b></div><div><small>LTV / CLTV</small><b>{pct(r.inputs.ltv)} / {pct(r.inputs.cltv)}</b></div>
                    <div><small>Score</small><b>{r.inputs.fico}</b></div>
                    <div className={r.inputs.reserves < r.reservesRequired ? "bad" : ""}><small>Reserves</small><b>{r.inputs.reserves.toFixed(1)} mo.</b><span>{r.reservesRequired ? `${r.reservesRequired} required` : "None required"}</span></div>
                  </div>
                  <details className="acfind" open={i === 0 || !both}><summary>Findings ({r.findings.length})</summary>
                    {(["Approval conditions", "Income", "Assets and reserves", "Credit", "Property", "Red flags"] as const).map((cat) => { const fs = r.findings.filter((f) => f.cat === cat); return fs.length ? (
                      <div key={cat}><h5>{cat}</h5><ul>{fs.map((f, k) => <li key={k}>{f.text}</li>)}</ul></div>) : null; })}
                  </details>
                  <div className="actions">
                    {!chosen && r.status !== "bad" && <button className="btn sm" onClick={() => act({ type: "chooseAus", engine: e })}>Submit with {e} findings</button>}
                    <button className="btn sm" onClick={() => go("documents")}>Findings PDF in Documents</button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {both && (
        <div className="panel"><h3>Side by side</h3>
          <div className="tw"><table className="dtable"><thead><tr><th /><th>DU</th><th>LPA</th></tr></thead><tbody>
            {cmp.map(([k, f]) => { const a = f(runs[0]!), b = f(runs[1]!); return <tr key={k} className={a !== b ? "ausdiff" : ""}><td>{k}</td><td>{a}</td><td>{b}</td></tr>; })}
          </tbody></table></div>
          <p className="savenote" style={{ marginTop: 6 }}>Rows that differ are highlighted.</p>
        </div>
      )}

      {l.aus.length > 0 && (
        <div className="panel"><h3>Run history</h3>
          <div className="tw"><table className="dtable"><thead><tr><th>When</th><th>Engine</th><th>Submission</th><th>Recommendation</th><th className="r">DTI</th><th className="r">Score</th><th>By</th></tr></thead><tbody>
            {[...l.aus].reverse().map((r) => <tr key={r.engine + r.n}><td>{when(r.at)}</td><td>{r.engine}</td><td className="num">{r.n}</td><td><span className={`qmchip ${r.status}`}>{r.rec}</span></td><td className="r num">{pct(r.inputs.dti)}</td><td className="r num">{r.inputs.fico}</td><td>{r.by === "You" ? "Broker" : r.by}</td></tr>)}
          </tbody></table></div>
        </div>
      )}
    </>
  );
}
