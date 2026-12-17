"use client";

import type { Loan, PriceAdj } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import { isLocked, lockExpired } from "@/lib/domain/actions";
import { type Ctx, fundingDate } from "@/lib/domain/pipeline";
import { diff, fmt, fmtW, rel, toDate } from "@/lib/domain/calendar";
import { S } from "@/lib/domain/stages";
import { CONSTRUCTION_CLOSING, STATES, urlaLockedReason, urlaNumbers } from "@/lib/domain/urla";
import { disclosed as disclosedLoan } from "@/lib/domain/fees";
import { OCCUPANCIES, PROP_TYPES, PURPOSES, type Occupancy, type PropType, type Purpose } from "@/lib/pricing/products";
import { TXNS, TXN_LABEL, type Txn } from "@/lib/pricing/basis";
import { subFinRows, type PricingFact } from "@/lib/pricing/facts";
import { defaultConfig, type PricingConfig } from "@/lib/pricing/config";
import { adjustments, basePrice, eligibility, ladder, lpcPctFor, quote, settingsFor, ratios, search, type Quote } from "@/lib/pricing/engine";
import { productById } from "@/lib/pricing/products";
import { isFirstTimeBuyer, scenarioFromLoan } from "@/lib/pricing/scenario";
import { complianceOf } from "./LoanCompliance";
import { totalLoanView } from "@/lib/domain/totalLoan";
import CashToClose from "./CashToClose";

type Act = (a: LoanAction) => boolean;
const usd = (n: number) => (n < 0 ? "-$" : "$") + Math.round(Math.abs(n)).toLocaleString("en-US");
const pct = (n: number, d = 2) => (n * 100).toFixed(d) + "%";
const px = (n: number) => n.toFixed(3);
const sign = (v: number) => (v > 0 ? "+" : "") + v.toFixed(3);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function sheetLabel(c: PricingConfig) {
  const d = new Date(c.sheet.effective);
  return `Sheet ${c.sheet.id}, ${fmt(d)} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}${c.sheet.move ? `, market move ${sign(c.sheet.move)}` : ""}`;
}
export function dollarsLabel(l: Loan, final: number, amount = l.amount) {
  const d = ((final - 100) / 100) * amount, nd = l.channel === "Non-Delegated";
  return nd ? `${d >= 0 ? "Premium" : "Discount"} ${usd(Math.abs(d))}` : `${d >= 0 ? "Lender credit" : "Points"} ${usd(Math.abs(d))}`;
}

/** Badge for the drawer menu. */
export function pricingBadge(l: Loan, ctx: Ctx): { text: string; cls: string } | null {
  if (l.stage >= S.FUNDED || l.side && l.side.type !== "Notice of Incomplete" || !ctx.pricing) return null;
  if (lockExpired(l, ctx)) return { text: "Expired", cls: "late" };
  if (!isLocked(l, ctx)) {
    const p = productById(l.productId);
    if (p && !eligibility(ctx.pricing, scenarioFromLoan(l), p).ok) return { text: "!", cls: "late" };
    return { text: "Float", cls: "warn" };
  }
  const f = fundingDate(l);
  return f && toDate(l.lockExpires!) < f ? { text: "!", cls: "late" } : null;
}

function Breakdown({ l, q, extensions }: { l: Loan; q: { base: number; adj: PriceAdj[]; comp: number; final: number; net?: number; cap?: number }; extensions?: { days: number; cost: number; on: string }[] }) {
  const net = q.net ?? r3(q.base + q.adj.reduce((t, a) => t + a.v, 0)), cap = q.cap;
  const nd = l.channel === "Non-Delegated";
  return (
    <div className="tw"><table className="dtable">
      <thead><tr><th>Price breakdown</th><th>Source</th><th className="r">Price</th></tr></thead>
      <tbody>
        <tr><td>Base price at {l.rate.toFixed(3)}%</td><td className="src">Rate sheet</td><td className="r num">{px(q.base)}</td></tr>
        {q.adj.map((a, i) => <tr key={i}><td>{a.n}</td><td className="src">{a.src}</td><td className={`r num ${a.v < 0 ? "neg" : a.v > 0 ? "pos" : ""}`}>{sign(a.v)}</td></tr>)}
        <tr className="sub"><td colSpan={2}>Net price</td><td className="r num">{px(net)}</td></tr>
        {cap != null && net > cap && <tr><td>Price cap: {l.channel.toLowerCase()} maximum</td><td className="src">Lender setting</td><td className="r num neg">-{px(net - cap)}</td></tr>}
        {nd ? <tr><td colSpan={2}>Servicing release premium</td><td className="r num">Included</td></tr>
          : q.comp ? <tr><td>Lender-paid broker compensation ({q.comp.toFixed(3)}%)</td><td className="src">Comp plan</td><td className="r num neg">-{px(q.comp)}</td></tr>
          : <tr><td colSpan={2}>Broker compensation: borrower-paid (charged in Fees)</td><td className="r num">Not in price</td></tr>}
        {extensions?.map((x, i) => <tr key={`e${i}`}><td>Lock extension, {x.days} days ({fmt(toDate(x.on))})</td><td className="src">Lock terms</td><td className="r num neg">-{px(x.cost)}</td></tr>)}
        <tr className="tot"><td colSpan={2}>{nd ? "Price to correspondent" : "Final price"}</td><td className="r num">{px(q.final)}</td></tr>
        <tr><td colSpan={2}>{nd ? (q.final >= 100 ? "Premium paid to you above par" : "Discount below par") : (q.final >= 100 ? "Lender credit to borrower" : "Discount points paid by borrower")}</td>
          <td className="r num">{usd(Math.abs(((q.final - 100) / 100) * l.amount))}</td></tr>
      </tbody>
    </table></div>
  );
}

function FactSelect({ label, value, options, onChange, src, disabled }: { label: string; value: string; options: { v: string; label?: string; disabled?: boolean }[]; onChange: (v: string) => void; src: React.ReactNode; disabled: boolean }) {
  return (
    <div><small>{label}</small>
      <select value={value} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.v} value={o.v} disabled={o.disabled}>{o.label ?? o.v}</option>)}</select>
      <span>{src}</span></div>
  );
}
function FactMoney({ label, value, onSave, src, disabled, zero }: { label: string; value: number; onSave: (v: number) => void; src: React.ReactNode; disabled: boolean; zero?: boolean }) {
  return (
    <div><small>{label}</small>
      <span className="moneywrap"><span className="pre">$</span>
        <input key={value} defaultValue={value || zero ? Math.round(value).toLocaleString("en-US") : ""} readOnly={disabled} inputMode="decimal" aria-label={label}
          onBlur={(e) => { const t = e.target.value.replace(/[^0-9.]/g, ""); const v = t === "" ? 0 : Math.round(Number(t)); if (Number.isFinite(v) && v !== Math.round(value)) onSave(v); }}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} /></span>
      <span>{src}</span></div>
  );
}

function Input({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <label className="fld">{<span>{label}</span>}{children}{hint && <em>{hint}</em>}</label>;
}

export default function LoanPricing({ loan: l, ctx, act, go }: { loan: Loan; ctx: Ctx; act: Act; go: (tab: string) => void }) {
  const c = ctx.pricing ?? defaultConfig(ctx.now.day);
  const s = scenarioFromLoan(l), p = productById(l.productId)!, rq = ratios(s), n = urlaNumbers(l);
  const locked = isLocked(l, ctx), expired = lockExpired(l, ctx), done = l.stage >= S.FUNDED || (!!l.side && l.side.type !== "Notice of Incomplete");
  const el = eligibility(c, s, p), fund = fundingDate(l);
  const lockDays = c.lock.days.includes(l.pricing.lockDays) ? l.pricing.lockDays : 30;
  const set = (key: keyof Loan["pricing"], value: string | boolean | number) => act({ type: "setPricing", key, value });
  const editable = !locked && !expired && !done;
  const go1003 = (tab: string, label: string) => <button className="lnk" onClick={() => go(tab)}>{label}</button>;

  const urlaLock = urlaLockedReason(l);
  const factEdit = editable && !urlaLock;
  const factHint = urlaLock ?? (done ? "" : !editable ? "Locked: changes to pricing inputs go to the lock desk." : "");
  const setFact = (fact: PricingFact) => act({ type: "setPricingFact", fact });
  const purchase = l.purpose === "Purchase", txn = s.txn ?? "Standard", special = txn !== "Standard";
  const purposeLocked = disclosedLoan(l);
  const subRows = subFinRows(l);

  const floating = !(locked || (expired && l.lock)) && !done;
  const rates = done ? [] : ladder(c, s, l.productId, lockDays).rows.map((q) => q.rate);
  const pick = floating ? (r: number) => act({ type: "selectRate", productId: l.productId, rate: r }) : undefined;

  return (
    <div className={done ? "" : "pgrid"}>
    <div className="pmain">
      <div className="sectitle">Pricing <span>{sheetLabel(c)}</span></div>
      <div className="statgrid">
        <div className={`stat ${locked ? "good" : expired ? "risk" : "soon"}`}><small>Lock status</small><b>{locked ? "Locked" : expired ? "Lock expired" : "Floating"}</b>
          <span>{l.lock ? `${l.lock.relocked ? "Relocked" : `${l.lock.days}-day lock`} from ${fmt(toDate(l.lock.on))} · ${l.lock.sheetId}` : "Pick a rate and lock when the borrower is ready"}</span></div>
        <div className={`stat ${l.lockExpires && fund && toDate(l.lockExpires) < fund ? "risk" : ""}`}><small>Lock expires</small><b>{l.lockExpires && l.lock ? fmtW(toDate(l.lockExpires)) : "—"}</b>
          <span>{l.lockExpires && l.lock ? (fund ? (toDate(l.lockExpires) >= fund ? `Covers funding on ${fmt(fund)}` : `Expires before funding on ${fmt(fund)}`) : rel(diff(toDate(l.lockExpires), ctx.now.day))) : "Lock before ordering the ICD"}</span></div>
        <div className={`stat ${el.ok ? "" : "risk"}`}><small>Product</small><b>{p.name}</b><span>{el.ok ? p.investor : "Not eligible as entered"}</span></div>
        <div className="stat"><small>Note rate</small><b className="num">{l.rate.toFixed(3)}%</b><span>P&amp;I {usd(n.pi)}/mo.</span></div>
      </div>

      <div className="panel"><h3>Pricing inputs</h3>
        {factHint && <p className="savenote" style={{ marginTop: 0 }}>{factHint}</p>}
        <div className="factgrid fedit">
          <FactSelect label="Loan purpose" value={s.purpose} disabled={!factEdit} onChange={(v) => setFact({ k: "purpose", v: v as Purpose })}
            options={PURPOSES.map((x) => ({ v: x, disabled: purposeLocked && (x === "Purchase") !== purchase }))}
            src={go1003(purchase ? "s4" : "l1", purchase ? "4a" : "L1 refinance type")} />
          <FactSelect label="Occupancy" value={s.occupancy} disabled={!factEdit} onChange={(v) => setFact({ k: "occupancy", v: v as Occupancy })} options={OCCUPANCIES.map((x) => ({ v: x }))} src={go1003("s4", "4a")} />
          <div><small>Property type</small>
            <span className="fpair">
              <select value={s.propType} disabled={!factEdit} aria-label="Property type" onChange={(e) => setFact({ k: "propType", v: e.target.value as PropType })}>{PROP_TYPES.map((x) => <option key={x}>{x}</option>)}</select>
              <select value={s.units} disabled={!factEdit} aria-label="Units" onChange={(e) => setFact({ k: "units", v: +e.target.value })}>{[1, 2, 3, 4].map((u) => <option key={u} value={u}>{u} unit{u > 1 ? "s" : ""}</option>)}</select>
            </span><span>{go1003("l1", "L1 project type / 4a")}</span></div>
          <FactSelect label="Property state" value={s.state} disabled={!factEdit} onChange={(v) => setFact({ k: "state", v })} options={[...(s.state ? [] : [{ v: "", label: "Pick a state" }]), ...STATES.map((x) => ({ v: x }))]} src={go1003("s4", "4a (update the address too)")} />
          <FactSelect label="Transaction type" value={txn} disabled={!factEdit} onChange={(v) => setFact({ k: "txn", v: v as Txn })} options={TXNS.map((x) => ({ v: x, label: TXN_LABEL[x] }))} src={go1003("l1", "L1 transaction detail")} />
          {purchase && <FactMoney label="Sales price" value={s.sales} disabled={!factEdit} onSave={(v) => setFact({ k: "sales", v })} src={go1003("s4", "4a")} />}
          <FactMoney label={special ? "Appraised value (as completed)" : "Appraised value"} value={s.value} disabled={!factEdit} onSave={(v) => setFact({ k: "value", v })} src={go1003("s4", "4a")} />
          {txn === "Renovation" && <FactMoney label="Renovation costs" value={s.reno ?? 0} disabled={!factEdit} onSave={(v) => setFact({ k: "reno", v })} src={go1003("l4", "L4 line B")} />}
          {txn === "Construction" && <>
            <FactSelect label="Construction closing" value={s.closing || "Single-Closing"} disabled={!factEdit} onChange={(v) => setFact({ k: "closing", v })} options={CONSTRUCTION_CLOSING.map((x) => ({ v: x }))} src={go1003("l1", "L1")} />
            {purchase && <FactMoney label="Lot price" value={s.lot ?? 0} disabled={!factEdit} onSave={(v) => setFact({ k: "lot", v })} src={go1003("l1", "L1 original cost of lot")} />}
            <FactMoney label="Construction costs" value={s.build ?? 0} disabled={!factEdit} onSave={(v) => setFact({ k: "build", v })} src={go1003("l1", "L1 construction costs")} />
          </>}
          <FactMoney label="Subordinate financing" zero value={s.subFin} disabled={!factEdit || subRows > 1} onSave={(v) => setFact({ k: "subFin", v })} src={subRows > 1 ? go1003("s4", `${subRows} loans: change on 4b`) : go1003("s4", "4b")} />
          {purchase ? <FactSelect label="First-time homebuyer" value={s.fthb ? "Yes" : "No"} disabled={!factEdit} onChange={(v) => setFact({ k: "fthb", v: v === "Yes" })} options={[{ v: "Yes" }, { v: "No" }]} src={go1003("s5", "Declaration A1")} />
            : <div><small>First-time homebuyer</small><b>Not applicable</b><span>Refinance</span></div>}
          <div className="ro"><small>LTV / CLTV</small><b>{pct(rq.ltv)} / {pct(rq.cltv)}</b><span>{rq.basis ? `${rq.how}: ${usd(rq.basis)}` : "Enter the value"}</span></div>
          <div className="ro"><small>DTI</small><b>{s.dti == null ? "No income" : pct(s.dti, 1)}</b><span>{go1003("s2", "From the 1003")}</span></div>
          <div className="ro"><small>Credit score</small><b>{String(s.fico)}</b><span>{go1003("credit", "Representative score, from Credit")}</span></div>
        </div>
        <div className="form" style={{ marginTop: 14 }}>
          <Input label="Base loan amount" hint={editable && l.stage < S.CTC ? "Changes reprice the loan and update the 1003" : "Locked: changes go to the lock desk"}>
            <span className="moneywrap"><span className="pre">$</span>
              <input key={l.amount} defaultValue={l.amount.toLocaleString("en-US")} readOnly={!editable || l.stage >= S.CTC} inputMode="decimal"
                onBlur={(e) => { const v = Math.round(Number(e.target.value.replace(/[^0-9.]/g, ""))); if (v && v !== l.amount) act({ type: "setLoanAmount", amount: v }); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} /></span>
          </Input>
          {(() => {
            // Encompass calculates the total loan amount; TPO Layer shows its figure, or an estimate while it updates (lib/domain/totalLoan.ts).
            const tv = totalLoanView(l), financed = tv.amount - l.amount;
            const what = p.type === "FHA" ? "upfront MIP" : p.type === "VA" ? "funding fee" : "guarantee fee";
            return (
              <Input label="Total loan amount" hint={`${tv.label} · ${financed > 0 ? `includes ${usd(financed)} financed ${what}` : "nothing financed"}`}>
                <input value={usd(tv.amount)} readOnly tabIndex={-1} aria-label="Total loan amount" data-source={tv.source} />
                {tv.warning && <span className="totalwarn" role="alert">{tv.warning}</span>}
              </Input>
            );
          })()}
          <Input label="Lock period"><select value={lockDays} disabled={!editable} onChange={(e) => set("lockDays", +e.target.value)}>
            {c.lock.days.map((d) => <option key={d} value={d}>{d} days ({sign(settingsFor(c, p).lockAdj[d] ?? 0)})</option>)}</select></Input>
          {l.channel === "Wholesale" && <Input label="Broker compensation"><select value={l.pricing.comp} disabled={!editable} onChange={(e) => set("comp", e.target.value)}>
            <option value="LPC">Lender-paid ({lpcPctFor(c, p.id, l.amount).toFixed(3)}%)</option><option value="BPC">Borrower-paid (in Fees)</option></select></Input>}
          <Input label="County conforming limit, 1 unit" hint={`Blank = ${c.limits.year} baseline ${usd(c.limits.conf[0])}`}>
            <span className="moneywrap"><span className="pre">$</span><input key={l.pricing.areaLimit} defaultValue={l.pricing.areaLimit} readOnly={!editable} inputMode="decimal"
              onBlur={(e) => { const v = e.target.value.trim(); if (v !== l.pricing.areaLimit) set("areaLimit", v); }} /></span></Input>
          {p.type === "FHA" && <Input label="County FHA limit, 1 unit" hint={`Blank = ${c.limits.fhaYear} floor ${usd(c.limits.fha[0])}`}>
            <span className="moneywrap"><span className="pre">$</span><input key={l.pricing.fhaAreaLimit} defaultValue={l.pricing.fhaAreaLimit} readOnly={!editable} inputMode="decimal"
              onBlur={(e) => { const v = e.target.value.trim(); if (v !== l.pricing.fhaAreaLimit) set("fhaAreaLimit", v); }} /></span></Input>}
        </div>
        <div className="checkrow">
          {([["ami100", "Qualifying income at or under 100% of area median income (LLPA waiver with first-time homebuyer)"], ["escrowWaived", "Escrows waived"],
            ["vaEligible", "Borrower has VA eligibility (Certificate of Eligibility)"], ["usdaEligible", "Property and household income meet USDA limits"]] as const).map(([k, label]) => (
            <label key={k} className="chk"><input type="checkbox" checked={l.pricing[k]} disabled={!editable} onChange={(e) => set(k, e.target.checked)} />{label}</label>
          ))}
        </div>
        {!isFirstTimeBuyer(l) && l.pricing.ami100 && <p className="savenote">The AMI waiver only applies to first-time homebuyers (declaration A1 = No for every borrower).</p>}
      </div>

      <div className={`tolbar ${el.ok ? "ok" : "bad"}`}><span className={`dot ${el.ok ? "ok" : "no"}`} aria-hidden>{el.ok ? "✓" : "✕"}</span>
        <div><b>{p.name}: {el.ok ? "eligible as entered" : "not eligible as entered"}</b>
          <span>{el.ok ? `LTV ${pct(el.ltv)} against a ${el.maxLtv}% maximum.` : el.reasons.join(" ")} {el.notes.join(" ")}</span></div></div>

      {locked || (expired && l.lock) ? <><LockedCompliance l={l} ctx={ctx} go={go} /><LockedView l={l} c={c} act={act} expired={expired} done={done} /></>
        : done ? <p className="savenote">This loan is {l.stage >= S.FUNDED ? "funded" : "closed out"}. Pricing no longer applies.</p>
        : <FloatingView l={l} ctx={ctx} c={c} act={act} lockDays={lockDays} eligible={el.ok} go={go} />}
    </div>
    {!done && <CashToClose l={l} c={c} rates={rates} pick={pick} nd={l.channel === "Non-Delegated"} locked={!floating} />}
    </div>
  );
}

function FloatingView({ l, ctx, c, act, lockDays, eligible, go }: { l: Loan; ctx: Ctx; c: PricingConfig; act: Act; lockDays: number; eligible: boolean; go: (tab: string) => void }) {
  const s = scenarioFromLoan(l), results = search(c, s), L = ladder(c, s, l.productId, lockDays);
  const cur = quote(c, s, l.productId, l.rate, { lockDays });
  const onSheet = L.rows.some((q) => Math.abs(q.rate - l.rate) < 1e-6);
  const dtiAt = (r: number) => urlaNumbers({ ...l, rate: r }).back;
  const comp = new Map(L.rows.map((q) => [q.rate, complianceOf(l, ctx, q.rate)]));
  const passN = [...comp.values()].filter((x) => x.pf.passQM).length;
  const bf = comp.values().next().value?.pf;
  const curC = complianceOf(l, ctx);
  const choose = (pid: string, r: number) => act({ type: "selectRate", productId: pid, rate: r });
  return (
    <>
      <div className="panel"><h3>Compare products</h3>
        <div className="tw"><table className="dtable">
          <thead><tr><th>Product</th><th>Status</th><th className="r">Rate at par</th><th className="r">Price</th><th className="r">P&amp;I</th><th /></tr></thead>
          <tbody>{results.map((r) => (
            <tr key={r.p.id} className={r.p.id === l.productId ? "hl" : ""}>
              <td><b>{r.p.name}</b><span className="src">{r.p.investor}</span></td>
              <td>{r.ok ? <span className="pfchip ok">Eligible</span> : <span className="muted small">{r.reasons[0]}</span>}</td>
              <td className="r num">{r.ok && r.best ? `${r.best.rate.toFixed(3)}%` : "—"}</td>
              <td className="r num">{r.ok && r.best ? px(r.best.final) : "—"}</td>
              <td className="r num">{r.ok && r.best ? usd(r.best.pi) : "—"}</td>
              <td className="r">{r.p.id === l.productId ? <span className="tagc">Current</span> : r.ok && r.best && <button className="btn sm" onClick={() => choose(r.p.id, r.best!.rate)}>Use</button>}</td>
            </tr>))}</tbody>
        </table></div>
      </div>

      <div className="panel"><h3>Rate sheet: {productById(l.productId)!.name}, {lockDays}-day lock</h3>
        {!L.na && bf && (
          <>
            <div className="bfline"><span><b>Starting adjusted rate {bf.par == null ? "—" : bf.par.toFixed(3) + "%"}</b> (lowest rate at or above par)</span><span>APOR {bf.apor.toFixed(3)}%</span>
              <span>{bf.gap == null ? "" : `${bf.gap >= 0 ? bf.gap.toFixed(3) + "% above" : (-bf.gap).toFixed(3) + "% below"} APOR`}</span>
              <span className={`bfcap ${bf.cap ? "ok" : "no"}`}>{bf.cap === 2 ? "Up to 2 bona fide points excluded" : bf.cap === 1 ? "Up to 1 bona fide point excluded" : "No bona fide points can be excluded"}</span></div>
            <div className="legend3"><span className="lg pass" />Passes the QM points and fees test ({passN} of {L.rows.length} rates)<span className="lg fail" />Fails: the loan can&apos;t be QM at that rate</div>
          </>
        )}
        {L.na ? <p className="ferr">{L.na}</p> : (
          <div className="tw"><table className="dtable sheet">
            <thead><tr><th>Rate</th><th className="r">Price</th><th className="r">{l.channel === "Non-Delegated" ? "Premium or discount" : "Credit or points"}</th><th className="r">Monthly P&amp;I</th><th className="r">Points and fees</th><th>QM status</th><th className="r">DTI</th></tr></thead>
            <tbody>{L.rows.map((q: Quote) => {
              const on = Math.abs(q.rate - l.rate) < 1e-6, dti = dtiAt(q.rate), x = comp.get(q.rate)!;
              return (
                <tr key={q.rate} className={`${on ? "picked " : ""}${x.pf.passQM ? "pf-pass" : "pf-fail"}`}>
                  <td><button className="ratebtn" aria-pressed={on} onClick={() => !on && choose(l.productId, q.rate)}><span className="rdot" /><b className="num">{q.rate.toFixed(3)}%</b>
                    {on && <span className="tagc">Selected</span>}{L.par && q.rate === L.par.rate && <span className="tagp">Par</span>}{q.capped && <span className="tagp">Cap</span>}</button></td>
                  <td className="r num">{px(q.final)}</td>
                  <td className={`r num ${q.dollars < 0 ? "neg" : "pos"}`}>{dollarsLabel(l, q.final)}</td>
                  <td className="r num">{usd(q.pi)}</td>
                  <td className="r"><span className={`pfchip ${x.pf.passQM ? "ok" : "no"}`} title={`${usd(x.pf.total)} of ${usd(x.pf.qLim)} allowed${x.pf.bf ? `, ${x.pf.bf.toFixed(3)}% bona fide points excluded` : ""}`}>
                    {x.pf.passQM ? "✓" : "✗"} {pct(x.pf.pct)}{x.pf.bf ? <em> BF {x.pf.bf.toFixed(2)}</em> : null}</span></td>
                  <td><span className={`qmchip ${x.cls}`} title={x.why}>{x.qm.replace("QM ", "")}{x.hpml ? " · HPML" : ""}</span></td>
                  <td className={`r num ${dti > 0.5 ? "neg" : dti > 0.45 ? "warnc" : ""}`}>{pct(dti, 1)}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
        {!L.na && <p className="savenote" style={{ marginTop: 8 }}>Points and fees at each rate count lender fees, {l.channel === "Non-Delegated" ? "" : l.pricing.comp === "LPC" ? "lender-paid broker comp, " : "borrower-paid broker comp, "}and discount points, minus bona fide points (BF) when the rate is below the starting adjusted rate. QM status uses an estimated APR against the APOR in Lender settings. Details in <button className="lnk" onClick={() => go("compliance")}>Compliance</button>.</p>}
        {!onSheet && !L.na && <p className="savenote" style={{ marginTop: 8 }}>The current rate ({l.rate.toFixed(3)}%) isn&apos;t on today&apos;s sheet for this product. Pick a rate above.</p>}
      </div>

      {!L.na && (
        <div className="panel"><h3>Price at {l.rate.toFixed(3)}%</h3>
          <Breakdown l={l} q={cur} />
          <div className="actions">
            <button className="btn primary" disabled={!eligible || !onSheet}
              onClick={() => act({ type: "lockLoan", productId: l.productId, rate: l.rate, days: lockDays, sheetId: c.sheet.id, base: cur.base, adj: cur.adj, comp: cur.comp, final: cur.final })}>
              Lock at {l.rate.toFixed(3)}% for {lockDays} days</button>
            <span className="savenote">Locks through {fmtW(new Date(ctx.now.day.getTime() + lockDays * 864e5))}{fundingDate(l) ? `; funding ${fmt(fundingDate(l))}` : ""}.</span>
          </div>
          {!curC.pf.passQM && <div className="tolbar bad" style={{ marginTop: 10 }}><span className="dot no">✕</span><div><b>{l.rate.toFixed(3)}% fails the QM points and fees test</b>
            <span>{usd(curC.pf.total)} is over the {usd(curC.pf.qLim)} limit. At this rate the loan can&apos;t be QM. Pick a rate highlighted green, or lower the fees in Compliance.</span></div></div>}
          {!eligible && <p className="savenote" style={{ marginTop: 8 }}>Locking is off until the loan fits the product. Use Compare products to find one that does.</p>}
        </div>
      )}
    </>
  );
}

function LockedView({ l, c, act, expired, done }: { l: Loan; c: PricingConfig; act: Act; expired: boolean; done: boolean }) {
  const lk = l.lock!, used = lk.extensions.reduce((t, x) => t + x.days, 0), left = c.lock.extMax - used;
  const s = scenarioFromLoan(l), p = productById(lk.productId)!;
  const market = quote(c, s, lk.productId, lk.rate, { lockDays: lk.days });
  // relock at worst case: the lower of the locked base and today's base, current adjustments for the relock period, plus the relock fee
  const worstBase = Math.min(lk.base, basePrice(c, lk.productId, lk.rate));
  const radj = [...adjustments(c, s, p, c.lock.relockDays).adj, { n: "Relock fee", v: -c.lock.relockFee, src: "Lock terms" }];
  const relockQ = quote(c, s, lk.productId, lk.rate, { base: worstBase, adj: radj });
  return (
    <>
      <div className="panel"><h3>Locked price: {p.name} at {lk.rate.toFixed(3)}%</h3>
        <p className="savenote" style={{ margin: "0 0 10px" }}>Locked {fmtW(toDate(lk.on))} on sheet {lk.sheetId} for {lk.days} days{lk.relocked ? " (relock at worst case)" : ""}.
          Today&apos;s market at this rate: {px(market.final)} ({market.final >= lk.final ? "better" : "worse"} than the lock, for comparison only).</p>
        <Breakdown l={l} q={{ base: lk.base, adj: lk.adj, comp: lk.comp, final: lk.final }} extensions={lk.extensions} />
      </div>
      {!expired && !done && (
        <div className="panel"><h3>Extend the lock</h3>
          <p className="savenote" style={{ margin: "0 0 10px" }}>{c.lock.extPerDay.toFixed(3)} points per day, up to {c.lock.extMax} days in total ({used} used).</p>
          <div className="actions" style={{ marginTop: 0 }}>
            {[7, 15].map((d) => (
              <button key={d} className="btn" disabled={d > left} onClick={() => act({ type: "extendLock", days: d, cost: r3(d * c.lock.extPerDay) })}>
                Extend {d} days (−{(d * c.lock.extPerDay).toFixed(3)}) to {fmt(new Date(toDate(l.lockExpires!).getTime() + d * 864e5))}</button>
            ))}
          </div>
        </div>
      )}
      {expired && !done && (
        <div className="panel badpanel"><h3>Lock expired {fmtW(toDate(l.lockExpires!))}</h3>
          <p className="savenote" style={{ margin: "0 0 10px" }}>Relocks use the worse of the original locked base price and today&apos;s, current adjustments for a {c.lock.relockDays}-day lock, and a {c.lock.relockFee.toFixed(3)} relock fee.</p>
          <Breakdown l={l} q={relockQ} />
          <div className="actions"><button className="btn primary" onClick={() => act({ type: "relock", days: c.lock.relockDays, sheetId: c.sheet.id, base: relockQ.base, adj: relockQ.adj, comp: relockQ.comp, final: relockQ.final })}>
            Relock at {lk.rate.toFixed(3)}% for {c.lock.relockDays} days ({px(relockQ.final)})</button></div>
        </div>
      )}
    </>
  );
}

function LockedCompliance({ l, ctx, go }: { l: Loan; ctx: Ctx; go: (tab: string) => void }) {
  const x = complianceOf(l, ctx);
  return (
    <div className={`tolbar ${x.pf.passQM && !x.hoepa ? "ok" : "bad"}`}><span className={`dot ${x.pf.passQM && !x.hoepa ? "ok" : "no"}`}>{x.pf.passQM && !x.hoepa ? "✓" : "✕"}</span>
      <div><b>At the locked rate: points and fees {x.pf.passQM ? "pass" : "fail"} ({pct(x.pf.pct, 3)} of {pct(x.pf.qLim / l.amount, 2)} allowed) · {x.qm}{x.hpml ? " · HPML" : ""}{x.hoepa ? " · High-cost" : ""}</b>
        <span>{x.why} <button className="lnk" onClick={() => go("compliance")}>Open Compliance</button></span></div></div>
  );
}
