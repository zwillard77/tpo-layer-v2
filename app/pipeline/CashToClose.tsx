"use client";

import { useMemo, useState } from "react";
import type { Loan } from "@/lib/los/types";
import type { PricingConfig } from "@/lib/pricing/config";
import { cashToClose, type CashToClose as C2C } from "@/lib/pricing/cashToClose";

const usd = (n: number) => (n < 0 ? "-$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-US");
const usdK = (n: number) => (Math.abs(n) >= 1000 ? `${n < 0 ? "-" : ""}$${(Math.abs(n) / 1000).toFixed(Math.abs(n) >= 100000 ? 0 : 1)}k` : usd(n));

/** Right-hand panel on the loan Pricing screen: cash to close at the selected rate, and how it moves across the rate sheet. */
export default function CashToClose({ l, c, rates, pick, nd, locked }: { l: Loan; c: PricingConfig; rates: number[]; pick?: (r: number) => void; nd: boolean; locked: boolean }) {
  const cur = cashToClose(l, c, l.rate);
  const all = useMemo(() => {
    const rs = [...new Set([...rates, l.rate].map((r) => +r.toFixed(3)))].sort((a, b) => a - b);
    return rs.map((r) => cashToClose(l, c, r));
  }, [l, c, rates]);
  const short = cur.cash - cur.available;
  const due: [string, number, string?][] = [
    ["Purchase price", cur.purchase], ["Improvements and land", cur.otherDue], ["Payoffs", cur.payoffs, "Refinance payoff and debts paid at closing (1003 L4)"],
    ["Closing costs", cur.closingCosts, "Borrower-paid fees in sections A, B, C, E and H"], ["Discount points (fee)", cur.pointsFees],
    ["Broker compensation, borrower-paid", cur.bpc], ["Prepaids", cur.prepaids, `Includes ${usd(cur.prepaidInterest)} prepaid interest (15 days at this rate)`],
    ["Initial escrow", cur.escrow], [`Discount points at ${l.rate.toFixed(3)}%`, cur.points, "From the rate sheet: price below par"],
  ];
  const less: [string, number, string?][] = [
    ["Loan amount", cur.loans, "Includes any financed MI, funding fee and second lien"], ["Seller credits", cur.sellerCredits],
    ["Other credits", cur.otherCredits, "Earnest money, gift of equity and other credits (1003 L4)"], [`Lender credit at ${l.rate.toFixed(3)}%`, cur.lenderCredit, "From the rate sheet: price above par"],
  ];

  return (
    <aside className="ctc" aria-label="Cash to close">
      <div className="ctc-h"><small>Estimated cash to close</small><span className="muted small">at {l.rate.toFixed(3)}%{locked ? " (locked)" : ""}</span></div>
      <div className="ctc-hero"><b className="num">{usd(Math.abs(cur.cash))}</b><span>{cur.cash >= 0 ? "due from the borrower" : "cash back to the borrower"}</span></div>
      <div className={`ctc-funds ${cur.cash <= 0 || short <= 0 ? "ok" : "bad"}`}>
        <span className={`dot ${cur.cash <= 0 || short <= 0 ? "ok" : "no"}`} aria-hidden>{cur.cash <= 0 || short <= 0 ? "✓" : "!"}</span>
        <span>{cur.cash <= 0 ? "No funds needed at closing." : short <= 0 ? `Covered: ${usd(cur.available)} in liquid assets on the 1003, ${usd(-short)} left over.` : cur.available ? `Short ${usd(short)}: only ${usd(cur.available)} in liquid assets on the 1003.` : "No liquid assets on the 1003 yet, so funds to close aren't verified."}</span>
      </div>

      <table className="ctc-t"><tbody>
        {due.filter(([, v]) => v).map(([k, v, why]) => <tr key={k}><td>{k}{why && <span>{why}</span>}</td><td className="num">{usd(v)}</td></tr>)}
        <tr className="sub"><td>Total due</td><td className="num">{usd(cur.totalDue)}</td></tr>
        {less.filter(([, v]) => v).map(([k, v, why]) => <tr key={k} className="less"><td>{k}{why && <span>{why}</span>}</td><td className="num">−{usd(v)}</td></tr>)}
        <tr className="tot"><td>{cur.cash >= 0 ? "Cash to close" : "Cash back"}</td><td className="num">{usd(Math.abs(cur.cash))}</td></tr>
      </tbody></table>
      {cur.lenderCreditLost > 0 && <p className="ctc-note warnt">{usd(cur.lenderCreditLost)} of lender credit at this rate can&apos;t be used: it&apos;s more than the closing costs, prepaids and escrows. A lower rate would use it.</p>}
      {nd && <p className="ctc-note">Correspondent loan: the rate sheet price is paid to you, not the borrower, so it doesn&apos;t change the borrower&apos;s cash to close. Only prepaid interest moves with the rate.</p>}

      {all.length > 1 && <RateChart all={all} cur={l.rate} pick={pick} nd={nd} />}
      <p className="ctc-note">Estimate from the 1003 (price, payoffs, credits), the Fees section and the rate sheet. Change fees in Fees and credits on the 1003 (section L4).</p>
    </aside>
  );
}

/* ---------- chart: cash to close by rate (top) and points or lender credit by rate (bottom), sharing the rate axis ---------- */
function RateChart({ all, cur, pick, nd }: { all: C2C[]; cur: number; pick?: (r: number) => void; nd: boolean }) {
  const [hov, setHov] = useState<number | null>(null);
  const W = 340, padL = 44, padR = 10, top = 12, h1 = 120, gap = 30, h2 = nd ? 0 : 78, bottom = 30;
  const H = top + h1 + (nd ? 0 : gap + h2) + bottom;
  const n = all.length, x = (i: number) => padL + (n === 1 ? (W - padL - padR) / 2 : (i * (W - padL - padR)) / (n - 1));
  const cash = all.map((d) => d.cash), lo = Math.min(...cash), hi = Math.max(...cash), span = hi - lo || 1;
  const y1 = (v: number) => top + h1 - ((v - (lo - span * 0.08)) / (span * 1.16)) * h1;
  const net = all.map((d) => d.points - d.lenderCredit - d.lenderCreditLost); // + = points paid, - = credit offered
  const m = Math.max(1, ...net.map(Math.abs)), z = top + h1 + gap + h2 / 2, y2 = (v: number) => z - (v / m) * (h2 / 2);
  const bw = Math.max(4, Math.min(14, (W - padL - padR) / n - 3));
  const ci = all.findIndex((d) => Math.abs(d.rate - cur) < 1e-6), hi_ = hov ?? ci, hd = all[hi_];
  const line = all.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y1(d.cash).toFixed(1)}`).join("");
  const ticks = [lo, (lo + hi) / 2, hi];
  const lab = (i: number) => n <= 9 || i % Math.ceil(n / 7) === 0 || i === ci;

  return (
    <div className="ctc-chart">
      <div className="ctc-ch"><b>How the rate changes cash to close</b><span className="muted small">{pick ? "Click a rate to select it" : "Today's sheet, for comparison"}</span></div>
      {!nd && <div className="ctc-leg"><span><i className="swatch pts" />Discount points (cost)</span><span><i className="swatch cred" />Lender credit</span></div>}
      <div className="ctc-svgwrap">
        {hd && (
          <div className="ctc-tip" aria-live="polite">
            <b>{hd.rate.toFixed(3)}%{hi_ === ci ? " (selected)" : ""}</b>
            <span>Cash to close <b className="num">{usd(hd.cash)}</b></span>
            {!nd && <span>{hd.points ? `Points ${usd(hd.points)}` : hd.lenderCredit + hd.lenderCreditLost ? `Lender credit ${usd(hd.lenderCredit + hd.lenderCreditLost)}${hd.lenderCreditLost ? ` (${usd(hd.lenderCreditLost)} unused)` : ""}` : "Par: no points or credit"}</span>}
            {ci >= 0 && hi_ !== ci && <span className="muted">{hd.cash > all[ci].cash ? "+" : "−"}{usd(Math.abs(hd.cash - all[ci].cash))} vs selected</span>}
          </div>
        )}

        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Cash to close from ${usd(lo)} to ${usd(hi)} across ${n} rates`} onMouseLeave={() => setHov(null)}>
          {/* top: cash to close */}
          {ticks.map((t, k) => <g key={k}><line x1={padL} x2={W - padR} y1={y1(t)} y2={y1(t)} className="grid" /><text x={padL - 6} y={y1(t) + 3.5} className="ax" textAnchor="end">{usdK(t)}</text></g>)}
          <text x={padL} y={top - 2} className="ax">Cash to close</text>
          {hd && <line x1={x(hi_)} x2={x(hi_)} y1={top} y2={top + h1 + (nd ? 0 : gap + h2)} className="xhair" />}
          <path d={line} className="c2c-line" />
          {all.map((d, i) => <circle key={d.rate} cx={x(i)} cy={y1(d.cash)} r={i === ci ? 6 : i === hov ? 5 : 3.5} className={`c2c-dot${i === ci ? " on" : ""}`} />)}
          {ci >= 0 && <text x={Math.min(W - padR, Math.max(padL, x(ci)))} y={y1(all[ci].cash) - 10} className="lbl" textAnchor={ci > n * 0.7 ? "end" : ci < n * 0.3 ? "start" : "middle"}>{usd(all[ci].cash)}</text>}
          {/* bottom: points (up) or credit (down) */}
          {!nd && <>
            <text x={padL} y={top + h1 + gap - 4} className="ax">Points or credit</text>
            <line x1={padL} x2={W - padR} y1={z} y2={z} className="zero" />
            <text x={padL - 6} y={z - h2 / 2 + 8} className="ax" textAnchor="end">cost</text>
            <text x={padL - 6} y={z + h2 / 2} className="ax" textAnchor="end">credit</text>
            {all.map((d, i) => { const v = net[i], y = y2(v), hgt = Math.max(1, Math.abs(y - z));
              return <rect key={d.rate} x={x(i) - bw / 2} y={v >= 0 ? y : z} width={bw} height={hgt} rx={Math.min(3, hgt / 2)} className={`bar ${v >= 0 ? "pts" : "cred"}${i === ci ? " on" : ""}`} />; })}
          </>}
          {/* rate axis */}
          {all.map((d, i) => lab(i) && <text key={d.rate} x={x(i)} y={H - 12} className={`ax${i === ci ? " cur" : ""}`} textAnchor="middle">{d.rate.toFixed(3)}</text>)}
          <text x={W - padR} y={H - 1} className="ax" textAnchor="end">Rate (%)</text>
          {/* hit targets */}
          {all.map((d, i) => <rect key={d.rate} x={x(i) - (W - padL - padR) / Math.max(1, n - 1) / 2} y={0} width={(W - padL - padR) / Math.max(1, n - 1)} height={H - 14} className="hit"
            onMouseEnter={() => setHov(i)} onClick={() => pick && i !== ci && pick(d.rate)} style={{ cursor: pick ? "pointer" : "default" }}>
            <title>{`${d.rate.toFixed(3)}%: cash to close ${usd(d.cash)}`}</title></rect>)}
        </svg>
      </div>
      <details className="ctc-table"><summary>Show as a table</summary>
        <table className="dtable"><thead><tr><th>Rate</th>{!nd && <th className="r">Points / credit</th>}<th className="r">Cash to close</th></tr></thead><tbody>
          {all.map((d, i) => <tr key={d.rate} className={i === ci ? "picked" : ""}><td className="num">{d.rate.toFixed(3)}%</td>
            {!nd && <td className="r num">{d.points ? `Points ${usd(d.points)}` : d.lenderCredit + d.lenderCreditLost ? `Credit ${usd(d.lenderCredit + d.lenderCreditLost)}` : "Par"}</td>}
            <td className="r num">{usd(d.cash)}</td></tr>)}
        </tbody></table></details>
    </div>
  );
}
