"use client";

import type { Loan } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import type { Ctx } from "@/lib/domain/pipeline";
import { toDate } from "@/lib/domain/calendar";
import { closedOut } from "@/lib/domain/stages";
import { urlaNumbers } from "@/lib/domain/urla";
import { defaultConfig, type PricingConfig } from "@/lib/pricing/config";
import { brokerComp, compliance, complianceFails, type Compliance } from "@/lib/compliance/compliance";

type Act = (a: LoanAction) => boolean;
const usd2 = (n: number) => { const v = Math.abs(n); return (n < 0 ? "-$" : "$") + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); };
const pct = (n: number, d = 3) => (n * 100).toFixed(d) + "%";
const ovr = (v: number) => (v >= 0 ? `${v.toFixed(3)}% over` : `${(-v).toFixed(3)}% under`);

/** Consummation year picks the threshold table: the closing year, or this year if there's no closing date. */
export const complianceYear = (l: Loan, ctx: Ctx) => (l.closing ? toDate(l.closing).getFullYear() : ctx.now.day.getFullYear());
export const complianceOf = (l: Loan, ctx: Ctx, r = l.rate) => compliance(l, ctx.pricing ?? defaultConfig(ctx.now.day), r, complianceYear(l, ctx));

export function complianceBadge(l: Loan, ctx: Ctx): { text: string; cls: string } | null {
  if (l.stage < 2 || closedOut(l)) return null;
  const c = complianceOf(l, ctx), n = complianceFails(c);
  return n ? { text: String(n), cls: "late" } : c.hpml || c.cls !== "good" ? { text: "!", cls: "warn" } : null;
}

const Ok = ({ ok, yes, no }: { ok: boolean; yes: string; no: string }) => <span className={`cst ${ok ? "ok" : "bad"}`}><span className={`dot ${ok ? "ok" : "no"}`}>{ok ? "✓" : "✕"}</span>{ok ? yes : no}</span>;

export default function LoanCompliance({ loan: l, ctx, go }: { loan: Loan; ctx: Ctx; act: Act; go: (tab: string) => void }) {
  const cfg: PricingConfig = ctx.pricing ?? defaultConfig(ctx.now.day);
  const c: Compliance = complianceOf(l, ctx), pf = c.pf, room = pf.qLim - pf.total, comp = brokerComp(l, cfg), n = urlaNumbers(l);
  const nd = l.channel === "Non-Delegated";
  return (
    <>
      <div className="sectitle">Compliance <span>Federal mortgage tests · {pf.year} thresholds</span></div>
      <p className="savenote">At the {l.lock ? "locked" : "current"} rate of {l.rate.toFixed(3)}%. APR is estimated; APOR is a {cfg.apor.asOf} (Lender settings). The real build reads the lender&apos;s compliance engine report from Encompass. To see every rate, open <button className="lnk" onClick={() => go("pricing")}>Pricing</button>.</p>

      <div className="cgrid">
        <div className={`ccard ${c.cls}`}><small>Ability to repay</small><b>{c.qm}</b><span>{c.why}</span></div>
        <div className={`ccard ${pf.passQM ? "good" : "bad"}`}><small>QM points and fees</small><b>{pf.passQM ? "Pass" : "Fail"}</b>
          <span>{usd2(pf.total)} is {pct(pf.pct)} vs a limit of {usd2(pf.qLim)}. {pf.passQM ? `${usd2(room)} of room left.` : `${usd2(-room)} over.`}</span></div>
        <div className={`ccard ${c.hoepa ? "bad" : "good"}`}><small>High-cost (HOEPA)</small><b>{c.hoepa ? "High-cost" : "Not high-cost"}</b>
          <span>{c.hoepaRate ? "APR over APOR by more than 6.5%." : !pf.passHOEPA ? `Points and fees over ${pf.hLabel}.` : "Passes the rate and points-and-fees triggers."}</span></div>
        <div className={`ccard ${c.hpml ? "mid" : "good"}`}><small>Higher-priced (HPML)</small><b>{c.hpml ? "HPML" : "Not HPML"}</b>
          <span>APR is {ovr(c.spread)} APOR; the trigger is {c.hpmlT}%{c.jumbo ? " for jumbo loans" : ""}.</span></div>
      </div>

      <div className="panel"><h3>Rate tests: APR compared with APOR</h3>
        <div className="tw"><table className="dtable"><thead><tr><th>Test</th><th className="r">Threshold</th><th className="r">This loan</th><th>Result</th></tr></thead><tbody>
          <tr><td>APR<span className="src">APOR {c.apor.toFixed(3)}% ({cfg.apor.asOf})</span></td><td /><td className="r num"><b>{c.apr.toFixed(3)}%</b></td><td>Spread {c.spread.toFixed(3)}%</td></tr>
          <tr><td>QM safe harbor</td><td className="r num">under APOR + 1.500%</td><td className="r num">{c.spread.toFixed(3)}%</td><td><Ok ok={c.spread < 1.5} yes="Within" no="Outside" /></td></tr>
          <tr><td>General QM price limit</td><td className="r num">under APOR + {c.qmLimit.toFixed(3)}%</td><td className="r num">{c.spread.toFixed(3)}%</td><td><Ok ok={c.spread < c.qmLimit} yes="Within" no="Over" /></td></tr>
          <tr><td>Higher-priced mortgage loan</td><td className="r num">APOR + {c.hpmlT.toFixed(3)}% or more</td><td className="r num">{c.spread.toFixed(3)}%</td><td><Ok ok={!c.hpml} yes="Not HPML" no="HPML" /></td></tr>
          <tr><td>High-cost rate trigger</td><td className="r num">over APOR + 6.500%</td><td className="r num">{c.spread.toFixed(3)}%</td><td><Ok ok={!c.hoepaRate} yes="Pass" no="Fail" /></td></tr>
        </tbody></table></div>
        {c.hpml && <div className="tolbar warn" style={{ marginTop: 12 }}><span className="dot no">!</span><div><b>HPML requirements apply</b>
          <span>Escrow taxes and insurance for at least 5 years, follow the HPML appraisal rules (a second appraisal for certain flipped properties), and confirm ability to repay is fully documented.</span></div></div>}
      </div>

      <div className="panel"><h3>Bona fide discount points: {pf.bf > 0 ? `${pf.bf.toFixed(3)}% excluded` : "none excluded"}</h3>
        <div className="statgrid">
          <div className="stat"><small>Starting adjusted rate</small><b className="num">{pf.par == null ? "—" : pf.par.toFixed(3) + "%"}</b><span>Lowest rate at or above par after adjustments{!nd && l.pricing.comp === "LPC" ? " and lender-paid comp" : ""}</span></div>
          <div className="stat"><small>APOR</small><b className="num">{pf.apor.toFixed(3)}%</b><span>{pf.gap == null ? "" : `Starting rate is ${pf.gap >= 0 ? pf.gap.toFixed(3) + "% above" : (-pf.gap).toFixed(3) + "% below"} APOR`}</span></div>
          <div className={`stat ${pf.cap ? "good" : "soon"}`}><small>Points that can be excluded</small><b className="num">Up to {pf.cap}</b><span>{pf.cap === 2 ? "Within 1% of APOR: up to 2 points" : pf.cap === 1 ? "Within 2% of APOR: up to 1 point" : "More than 2% over APOR: none"}</span></div>
          <div className="stat"><small>Points paid / excluded</small><b className="num">{pf.pts.toFixed(3)}% / {pf.bf.toFixed(3)}%</b><span>{pf.pts ? `${usd2((pf.pts * l.amount) / 100)} paid, ${usd2((pf.bf * l.amount) / 100)} excluded` : "No discount points at this rate"}</span></div>
        </div>
        <p className="savenote" style={{ marginTop: 8 }}>Each excluded point must lower the rate by an amount consistent with the lender&apos;s rate sheet.{pf.pts && !pf.bf && pf.cap ? " No points are excluded because the loan's rate isn't below the starting adjusted rate." : ""}{nd ? " Correspondent loans: discount points come from your own borrower pricing; add them as a Section A fee named \"Discount points\"." : ""}</p>
      </div>

      <div className="panel"><h3>Points and fees: {usd2(pf.total)} of {usd2(pf.qLim)} allowed</h3>
        <p className="savenote" style={{ margin: "0 0 8px" }}>QM limit: {pf.qLabel}. High-cost trigger: {pf.hLabel} ({usd2(pf.hLim)}).</p>
        <div className="pfbar" aria-hidden><i className={pf.passQM ? "" : "over"} style={{ width: `${Math.min(100, (pf.total / pf.qLim) * 100)}%` }} /></div>
        <div className="pfleg"><span>{pct(pf.pct)} of the loan</span><span>QM limit {usd2(pf.qLim)}</span></div>
        <div className="tw"><table className="dtable"><thead><tr><th>Counted in points and fees</th><th>Why</th><th className="r">Amount</th></tr></thead><tbody>
          {pf.items.length ? pf.items.map((i, k) => <tr key={k} className={i.bf ? "bfrow" : ""}><td>{i.n}</td><td className="muted">{i.why}</td><td className={`r num ${i.v < 0 ? "pos" : ""}`}>{usd2(i.v)}</td></tr>)
            : <tr><td colSpan={3} className="muted">Nothing counted.</td></tr>}
          <tr className="tot"><td colSpan={2}>Total points and fees</td><td className="r num">{usd2(pf.total)}</td></tr>
        </tbody></table></div>
        <details className="excl"><summary>Excluded charges ({pf.excl.length})</summary>
          <div className="tw"><table className="dtable"><tbody>{pf.excl.map((i, k) => <tr key={k}><td>{i.n}</td><td className="muted">{i.why}</td><td className="r num">{usd2(i.v)}</td></tr>)}</tbody></table></div>
          <p className="savenote">Third-party charges count when the provider is an affiliate of the lender or broker. Mark affiliates or change fees in <button className="lnk" onClick={() => go("fees")}>Fees</button>.</p></details>
      </div>

      <div className="panel"><h3>Other checks</h3>
        <div className="checks">
          <div><span className="dot ok">✓</span><span><b>Loan originator compensation</b>{nd ? "Correspondent loan: paid through the purchase price." : comp.kind === "LPC" ? "Lender-paid only. No borrower-paid comp on the loan." : "Borrower-paid only. No lender-paid comp taken from the price."}</span></div>
          <div><span className={`dot ${n.income > 0 && l.urla.assets.length ? "ok" : "no"}`}>{n.income > 0 && l.urla.assets.length ? "✓" : "✕"}</span><span><b>Ability to repay factors</b>{n.income > 0 && l.urla.assets.length ? `Income, assets and debts are on the 1003. Debt-to-income ${(n.back * 100).toFixed(1)}%.` : <>Income or assets are missing on the 1003. <button className="lnk" onClick={() => go("s1b")}>Open the 1003</button></>}</span></div>
          <div><span className="dot ok">✓</span><span><b>State tests</b>State high-cost and anti-predatory lending tests run in the lender&apos;s compliance engine in the real build.</span></div>
        </div>
      </div>
    </>
  );
}
