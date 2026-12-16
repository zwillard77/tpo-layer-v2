"use client";

import { useMemo, useState } from "react";
import type { FeeQuote, FeeQuoteAccess, Loan, Partner } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import { disclosed, tolerance } from "@/lib/domain/fees";
import { QUOTE_KINDS, TITLE_DIRECTORY, diffQuote, overrideAlerts, quoteBlocker, smartFeesSandbox, withQuote } from "@/lib/fees/smartfees";
import { feeQuoteAccess } from "@/lib/domain/partner";
import { useViewer } from "./viewer";

type Act = (a: LoanAction) => boolean;
const usd = (n: number) => { const v = Math.abs(n); return (n < 0 ? "-$" : "$") + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); };
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** SmartFees on the Fees page: order a pre-qual or full quote, compare it with the current fees, apply the lines you pick. */
export default function SmartFeesPanel({ loan: l, list, act, edit, partner }: { loan: Loan; list: Set<string>; act: Act; edit: boolean; partner: Partner }) {
  const role = useViewer().role, access = feeQuoteAccess(l, partner, role);
  const purchase = l.purpose === "Purchase";
  const [kind, setKind] = useState<FeeQuote["kind"]>("Full");
  const [prov, setProv] = useState(() => (TITLE_DIRECTORY.includes(l.req.titleCompany) ? l.req.titleCompany : ""));
  const [owners, setOwners] = useState(false);
  const req = { kind, titleProvider: kind === "Full" ? prov : undefined, owners: purchase && owners };
  const block = !edit ? "The loan has funded. Fees can't change." : access === "None" ? "" : quoteBlocker(l, req);
  const quotes = l.feeQuotes ?? [], latest = quotes.at(-1);

  return (
    <div className="panel sfpanel">
      <h3>SmartFees <span className="muted small" style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>· title, settlement, recording and transfer taxes by county</span></h3>
      <p className="savenote" style={{ marginTop: 0 }}><b>Sandbox:</b> quotes come from {smartFeesSandbox.label}, using sample rate rules for {l.urla.property.county || "the"} County, {l.urla.property.state || "?"}. Nothing is ordered from Cotality, and the amounts aren&apos;t real rate cards.</p>

      {access === "None" ? <p className="savenote"><b>The lender orders and applies SmartFees quotes for {partner.name}</b> on {l.channel === "Wholesale" ? "wholesale" : "non-delegated"} loans (set in Partner setup).</p> : <>
      <div className="form">
        <label className="fld"><span>Quote type</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as FeeQuote["kind"])} aria-label="Quote type">
            {QUOTE_KINDS.map((k) => <option key={k} value={k}>{k === "Full" ? "Full quote (guaranteed, picks providers)" : "Pre-qual quote (estimate, no providers)"}</option>)}
          </select></label>
        {kind === "Full" && <label className="fld"><span>Title and settlement provider</span>
          <select value={prov} onChange={(e) => setProv(e.target.value)} aria-label="Title and settlement provider">
            <option value="">Pick a provider</option>
            {TITLE_DIRECTORY.map((p) => <option key={p} value={p}>{p}{list.has(p) ? "" : " (not on the written list)"}</option>)}
          </select></label>}
        {purchase && <label className="fld"><span>Owner&apos;s policy</span><span className="cbrow"><input type="checkbox" checked={owners} onChange={(e) => setOwners(e.target.checked)} aria-label="Include owner's title policy" /> Include owner&apos;s title policy</span></label>}
      </div>
      {kind === "Full" && prov && !list.has(prov) && <p className="savenote">This provider isn&apos;t on the lender&apos;s written list. This app treats its title fees as shopped by the borrower (no tolerance limit). Use it only if the borrower picked it.</p>}
      {block ? <p className="ferr">{block}</p> : (
        <div className="actions" style={{ marginTop: 10 }}><button className="btn primary" onClick={() => act({ type: "orderFeeQuote", ...req })}>Get {kind === "Full" ? "full" : "pre-qual"} quote</button>
          {access === "Order" && <span className="muted small">You can order quotes to compare. The lender applies them.</span>}</div>
      )}
      </>}

      {latest && <QuoteView key={latest.id} l={l} q={latest} list={list} act={act} edit={edit} access={access} lender={role === "uw"} />}
      {quotes.length > 1 && (
        <details className="reqlist"><summary>Earlier quotes ({quotes.length - 1})</summary>
          <ul>{quotes.slice(0, -1).reverse().map((q) => <li key={q.id}><b>{q.id}</b> {q.kind} · {when(q.at)} · {q.inputs.county} County, {q.inputs.state}{q.titleProvider ? ` · ${q.titleProvider}` : ""} · {q.applied ? `applied ${q.applied.names.length}` : "not applied"}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

function QuoteView({ l, q, list, act, edit, access, lender }: { l: Loan; q: FeeQuote; list: Set<string>; act: Act; edit: boolean; access: FeeQuoteAccess; lender: boolean }) {
  const rows = useMemo(() => diffQuote(l, q), [l, q]);
  const [pick, setPick] = useState<string[]>(() => rows.filter((r) => r.kind !== "same").map((r) => r.line.name));
  const dis = disclosed(l);
  const before = tolerance(l, list).total;
  const after = useMemo(() => tolerance({ ...l, fees: withQuote(l, q, pick, "preview") }, list).total, [l, q, pick, list]);
  const borrower = q.lines.filter((x) => x.paidBy === "Borrower").reduce((t, x) => t + x.amount, 0);
  const [ovr, setOvr] = useState(false), [why, setWhy] = useState("");
  const canApply = edit && !q.applied && access === "Order and apply";
  const toggle = (n: string) => setPick((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]));

  return (
    <div className="sfquote">
      <div className="sfqh"><b>Quote {q.id}</b><span className={`tagp ${q.guaranteed ? "" : "muted"}`}>{q.guaranteed ? "Full · guaranteed" : "Pre-qual · estimate"}</span>
        <span className="muted small">{when(q.at)} · {q.inputs.county} County, {q.inputs.state} {q.inputs.zip}{q.titleProvider ? ` · ${q.titleProvider}` : ""} · borrower pays {usd(borrower)}</span></div>
      {q.applied && <p className="savenote">Applied {q.applied.names.length} fee{q.applied.names.length > 1 ? "s" : ""} on {when(q.applied.at)}{q.applied.by ? ` by the ${q.applied.by.toLowerCase()}` : ""}{q.applied.override ? " with an override after the Loan Estimate" : ""}.</p>}
      <div className="tw"><table className="dtable sfq">
        <thead><tr><th><span className="vh">Apply</span></th><th>Fee</th><th>How SmartFees priced it</th><th>Paid by</th><th className="r">Now on the loan</th><th className="r">Quote</th><th className="r">Change</th></tr></thead>
        <tbody>{rows.map(({ line, fee, change, kind }) => (
          <tr key={line.name} className={kind === "same" ? "muted" : ""}>
            <td><input type="checkbox" checked={pick.includes(line.name)} disabled={!canApply} onChange={() => toggle(line.name)} aria-label={`Apply ${line.name}`} /></td>
            <td>{line.name}{kind === "new" && <span className="tagc">new</span>}</td>
            <td className="muted small">{line.basis}</td>
            <td className="small">{line.paidBy}</td>
            <td className="r num">{fee ? usd(fee.amount) : "—"}</td>
            <td className="r num">{usd(line.amount)}</td>
            <td className={`r num ${change > 0 ? "up" : change < 0 ? "down" : ""}`}>{kind === "same" ? "same" : (change > 0 ? "+" : "") + usd(change)}</td>
          </tr>))}</tbody>
      </table></div>
      {!q.applied && access === "Order" && edit && <p className="savenote">The lender applies quotes for your company.</p>}
      {canApply && !dis && (
        <div className="actions" style={{ marginTop: 10 }}>
          <button className="btn primary" disabled={!pick.length} onClick={() => act({ type: "applyFeeQuote", quoteId: q.id, names: pick })}>Apply {pick.length} fee{pick.length === 1 ? "" : "s"} to the loan</button>
          <span className="muted small">Updates the fees and the estimate (the Loan Estimate hasn&apos;t gone out).</span>
        </div>
      )}
      {canApply && dis && !ovr && (
        <div className="sflock"><span aria-hidden>🔒</span><div><b>Applying is locked: the Loan Estimate has gone out.</b>
          <span>{lender ? "Quotes can only be applied before the Loan Estimate. Override only if fees must change now." : "Quotes can only be applied before the Loan Estimate. You can still compare. Only the lender can apply it now, by override."}</span></div>
          {lender && <button className="btn sm danger" disabled={!pick.length} onClick={() => setOvr(true)}>Override</button>}</div>
      )}
      {canApply && dis && ovr && lender && (
        <div className="tolbar bad sfovr" role="alert"><span className="dot no">!</span>
          <div><b>Override: change fees after the Loan Estimate?</b>
            <span>This changes {pick.length} fee{pick.length === 1 ? "" : "s"} on a disclosed loan. Disclosed amounts stay as they were. {after > before ? `The tolerance cure goes from ${usd(before)} to ${usd(after)}.` : after ? `The tolerance cure stays at ${usd(after)}.` : "It stays within tolerance."} The loan file will show a warning that fees changed until a redisclosure is sent, and the override is logged in Activity.</span>
            <label className="fld" style={{ marginTop: 8 }}><span>Reason for the override</span><input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="For example: title company changed after a valid change of circumstance" aria-label="Reason for the override" maxLength={300} /></label>
            <div className="actions" style={{ marginTop: 8 }}>
              <button className="btn danger" disabled={why.trim().length < 5} onClick={() => act({ type: "applyFeeQuote", quoteId: q.id, names: pick, override: { reason: why } })}>Apply {pick.length} fee{pick.length === 1 ? "" : "s"} with override</button>
              <button className="btn" onClick={() => { setOvr(false); setWhy(""); }}>Cancel</button></div>
          </div></div>
      )}
    </div>
  );
}

/** Warning on the Fees screen for each quote applied after the Loan Estimate by override. */
export function OverrideWarnings({ loan: l, go }: { loan: Loan; go: (t: string) => void }) {
  const alerts = overrideAlerts(l);
  if (!alerts.length) return null;
  return <>{alerts.map(({ q, redisclosure }) => {
    const o = q.applied!.override!;
    return (
      <div key={q.id} className={`tolbar ${redisclosure ? "warn" : "bad"} sfwarn`} role="alert"><span className="dot no">!</span>
        <div><b>Fees changed after the Loan Estimate (override)</b>
          <span>{when(q.applied!.at)}{q.applied!.by ? ` by the ${q.applied!.by.toLowerCase()}` : ""}, from SmartFees quote {q.id}. Reason: {o.reason}</span>
          <ul>{o.changes.map((c) => <li key={c.name}>{c.name}: {c.from == null ? "added" : usd(c.from)} → {usd(c.to)}</li>)}</ul>
          <span>{redisclosure ? `Redisclosure ${redisclosure.status.toLowerCase()} on ${when(redisclosure.at)}, not sent yet. This warning clears once it's sent.` : "No redisclosure since. Redisclose with a valid change of circumstance (this warning clears once it's sent), or cure at closing."}{" "}
            <button className="lnk" onClick={() => go("packages")}>Doc packages</button></span></div></div>
    );
  })}</>;
}
