"use client";

import Link from "next/link";
import type { Channel } from "@/lib/los/types";
import { MOCK_PARTNER } from "@/lib/los/mockEncompass";
import { CHANNELS, CHANNEL_NAME, FEE_ACCESS, PKG_KINDS, settable } from "@/lib/domain/partner";
import { usePartner } from "../../pipeline/partnerSetup";
import { useViewer } from "../../pipeline/viewer";
import PartnerPermissions from "../../pipeline/PartnerPermissions";

const FEE_HELP: Record<string, string> = {
  None: "The lender orders and applies quotes.",
  Order: "The partner can order quotes to compare; the lender applies them.",
  "Order and apply": "The partner can order quotes and apply them before the Loan Estimate. After it, only the lender can apply, by override.",
};

/** Lender setting: what the partner company may do itself, by channel. */
export default function PartnerSetup() {
  const setup = usePartner(MOCK_PARTNER), p = setup.partner;
  const viewer = useViewer(), lender = viewer.role === "uw";

  return (
    <>
      <header className="top adm"><div className="wrap">
        <div className="brand"><div className="mark" aria-hidden>CR</div><div><b>Cobalt Ridge Wholesale</b><small>Lender admin · partner setup</small></div></div>
        <span className="proto">Sandbox · settings saved in this browser</span>
        <div className="me"><Link className="btn" href="/">Pipeline</Link><Link className="btn" href="/admin/pricing">Lender pricing settings</Link></div>
      </div></header>
      <main className="wrap">
        <h1>Partner setup: {p.name}</h1>
        <p className="sub">NMLS {p.nmls} (sample partner). Set what this company may do itself in each channel. Changes apply right away to every loan.</p>
        {!lender && <p className="ferr">You&apos;re viewing as the broker, so this page is read only. Switch &ldquo;Viewing as&rdquo; to the lender on the pipeline to change it (sandbox).</p>}

        <div className="psgrid">
          {CHANNELS.map((ch) => <ChannelCard key={ch} ch={ch} edit={lender} setup={setup} />)}
        </div>

        <h2 className="psh">What {p.name} is allowed to do</h2>
        <p className="sub">This outline is what the partner sees on its loans.</p>
        <div className="psgrid">{CHANNELS.map((ch) => <PartnerPermissions key={ch} partner={p} channel={ch} />)}</div>

        {lender && setup.changed && <p style={{ marginTop: 16 }}><button className="btn danger" onClick={() => { if (confirm("Restore this partner's permissions to the sample defaults?")) setup.reset(); }}>Restore sample defaults</button></p>}
      </main>
    </>
  );
}

function ChannelCard({ ch, edit, setup }: { ch: Channel; edit: boolean; setup: ReturnType<typeof usePartner> }) {
  const perms = setup.partner.perms[ch];
  return (
    <div className="panel"><h3>{CHANNEL_NAME[ch]}</h3>
      <p className="savenote" style={{ marginTop: 0 }}>{ch === "Wholesale"
        ? "The broker may draw initial disclosures. Everything after that is drawn by the lender."
        : "The correspondent may draw any part of the disclosures."}</p>
      <table className="dtable pstable"><thead><tr><th>DocMagic package</th><th>Who draws it</th></tr></thead><tbody>
        {PKG_KINDS.map((k) => {
          const can = settable(ch, k), mine = !!perms.draws[k];
          return <tr key={k}><td>{k}</td><td>{can ? (
            <div className="segs" role="group" aria-label={`${CHANNEL_NAME[ch]}: who draws ${k}`}>
              <button className="segb" aria-pressed={mine} disabled={!edit} onClick={() => setup.setDraw(ch, k, true)}>Partner</button>
              <button className="segb" aria-pressed={!mine} disabled={!edit} onClick={() => setup.setDraw(ch, k, false)}>Lender</button>
            </div>) : <span className="muted small">Lender (wholesale rule)</span>}</td></tr>;
        })}
      </tbody></table>
      <label className="fld" style={{ marginTop: 12 }}><span>SmartFees quotes</span>
        <select value={perms.feeQuotes} disabled={!edit} onChange={(e) => setup.setFeeQuotes(ch, e.target.value as typeof perms.feeQuotes)} aria-label={`${CHANNEL_NAME[ch]}: SmartFees quotes`}>
          {FEE_ACCESS.map((a) => <option key={a} value={a}>{a === "None" ? "No access" : a === "Order" ? "Order quotes only" : "Order and apply quotes"}</option>)}
        </select>
        <em>{FEE_HELP[perms.feeQuotes]}</em></label>
    </div>
  );
}
