"use client";

import { useEffect, useRef, useState } from "react";
import type { Channel, Loan, Purpose } from "@/lib/los/types";
import { PRODUCTS } from "@/lib/pricing/products";
import { blankBorrower, OCCUPANCY, REFI_TYPE } from "@/lib/domain/urla";
import { blankUrla, draftProblems, type NewLoanDraft } from "@/lib/los/register";
import { exportMismo, importMismo } from "@/lib/los/mismo";

const LOS = ["Jordan Pike", "Alicia Moreno", "Sam Whitfield"];
const m = (s: string) => s.replace(/[^0-9.]/g, "");
const money = (s: string) => { const v = Number(m(s)); return v ? v.toLocaleString("en-US") : ""; };

export function downloadText(text: string, name: string, type: string) {
  const u = URL.createObjectURL(new Blob([text], { type })), a = document.createElement("a");
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}

function scratchDraft(): NewLoanDraft {
  const urla = blankUrla();
  urla.borrowers = [blankBorrower()];
  return { source: "Manual", channel: "Wholesale", purpose: "Purchase", productId: "C30", amount: 0, rate: 0, loanOfficer: LOS[0], urla, notes: [] };
}

export default function NewLoan({ loans, sample, register, close }: { loans: Loan[]; sample: Loan; register: (d: NewLoanDraft) => Loan | null; close: () => void }) {
  const [draft, setDraft] = useState<NewLoanDraft | null>(null), [warn, setWarn] = useState<string[]>([]), [err, setErr] = useState(""), [drag, setDrag] = useState(false);
  const pick = useRef<HTMLInputElement>(null), first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); const k = (e: KeyboardEvent) => e.key === "Escape" && close(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [close]);

  const read = async (f: File) => {
    setErr("");
    if (!/\.xml$/i.test(f.name) && f.type !== "text/xml" && f.type !== "application/xml") return setErr("Choose a MISMO 3.4 file (.xml).");
    if (f.size > 10 * 1024 * 1024) return setErr("That file is over 10 MB. A MISMO loan file is usually well under 1 MB.");
    try { const r = importMismo(await f.text(), f.name); setDraft(r.draft); setWarn(r.warnings); }
    catch (e) { setErr(e instanceof Error ? e.message : "That file couldn't be read."); }
  };
  const set = (f: (d: NewLoanDraft) => void) => setDraft((d) => { if (!d) return d; const n = structuredClone(d); f(n); return n; });
  const problems = draft ? draftProblems(draft) : [];
  const dup = draft && loans.find((l) => l.urla.property.street && l.urla.property.street.toLowerCase() === draft.urla.property.street.trim().toLowerCase() && l.urla.borrowers[0]?.last.toLowerCase() === draft.urla.borrowers[0]?.last.trim().toLowerCase());

  return (
    <div className="modalwrap" role="dialog" aria-modal="true" aria-labelledby="nl-title" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal">
        <div className="modalh"><h2 id="nl-title">Start a new loan</h2><button className="x" onClick={close} aria-label="Close">✕</button></div>
        <p className="savenote" style={{ marginTop: 0 }}><b>Sandbox:</b> use sample files only, never a real borrower&apos;s file. The loan gets a sample SBX number; in the real build, Encompass assigns the loan number.</p>

        {!draft ? (
          <div className="nlchoose">
            <div className={`nlcard${drag ? " on" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) read(f); }}>
              <b>Import a MISMO 3.4 file</b>
              <span>Export the loan from your LOS as MISMO 3.4 (the 1003 / ULAD file) and drop it here. Borrowers, property, loan terms, income, assets and debts come in; you check them before registering.</span>
              <div className="actions"><button ref={first} className="btn primary" onClick={() => pick.current?.click()}>Choose MISMO 3.4 file</button>
                <button className="btn" onClick={() => downloadText(exportMismo(sample), `Sample MISMO 3.4 - ${sample.id}.xml`, "application/xml")}>Download a sample file</button></div>
              <input ref={pick} type="file" accept=".xml,application/xml,text/xml" hidden aria-label="MISMO 3.4 file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) read(f); }} />
              {err && <p className="ferr">{err}</p>}
            </div>
            <div className="nlcard">
              <b>Start from scratch</b>
              <span>Enter the basics: borrower, property, loan amount and product. Finish the full 1003 in the loan file afterwards.</span>
              <div className="actions"><button className="btn" onClick={() => setDraft(scratchDraft())}>Start from scratch</button></div>
            </div>
          </div>
        ) : (
          <>
            {draft.source === "MISMO 3.4" && (
              <div className="tolbar ok"><span className="dot ok">✓</span><div><b>Read {draft.fileName}</b><span>{draft.notes.join(" ")}</span></div></div>
            )}
            {warn.length > 0 && <ul className="incflags">{warn.map((w, i) => <li key={i} className="warn"><b>Check</b> {w}</li>)}</ul>}

            <div className="nlgrid">
              <fieldset><legend>Loan</legend>
                <label className="fld"><span>Channel</span><select value={draft.channel} onChange={(e) => set((d) => { d.channel = e.target.value as Channel; })}><option>Wholesale</option><option>Non-Delegated</option></select></label>
                <label className="fld"><span>Purpose</span><select value={draft.purpose} onChange={(e) => set((d) => { d.purpose = e.target.value as Purpose; if (d.purpose === "Refinance" && !d.urla.l1.refiType) d.urla.l1.refiType = "Limited Cash Out"; })}><option>Purchase</option><option>Refinance</option></select></label>
                {draft.purpose === "Refinance" && <label className="fld"><span>Refinance type</span><select value={draft.urla.l1.refiType} onChange={(e) => set((d) => { d.urla.l1.refiType = e.target.value; })}>{REFI_TYPE.map((r) => <option key={r}>{r}</option>)}</select></label>}
                <label className="fld"><span>Product</span><select value={draft.productId} onChange={(e) => set((d) => { d.productId = e.target.value; })}>{PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                <label className="fld"><span>Loan amount ($)</span><input inputMode="decimal" value={draft.amount ? draft.amount.toLocaleString("en-US") : ""} onChange={(e) => set((d) => { d.amount = Number(m(e.target.value)) || 0; })} /></label>
                <label className="fld"><span>Note rate (%) <i>optional</i></span><input inputMode="decimal" value={draft.rate || ""} placeholder="Pick later in Pricing" onChange={(e) => set((d) => { d.rate = Number(m(e.target.value)) || 0; })} /></label>
                <label className="fld"><span>Loan officer</span><input list="nl-lo" value={draft.loanOfficer} onChange={(e) => set((d) => { d.loanOfficer = e.target.value; })} /></label>
                <datalist id="nl-lo">{LOS.map((x) => <option key={x} value={x} />)}</datalist>
                <label className="fld"><span>Estimated closing <i>optional</i></span><input type="date" value={draft.closing ?? ""} onChange={(e) => set((d) => { d.closing = e.target.value || undefined; })} /></label>
              </fieldset>

              <fieldset><legend>Borrowers</legend>
                {draft.urla.borrowers.map((b, i) => (
                  <div key={i} className="nlrow">
                    <label className="fld"><span>{i ? `Co-borrower ${i}` : "Borrower"}: first name</span><input value={b.first} onChange={(e) => set((d) => { d.urla.borrowers[i].first = e.target.value; })} /></label>
                    <label className="fld"><span>Last name</span><input value={b.last} onChange={(e) => set((d) => { d.urla.borrowers[i].last = e.target.value; })} /></label>
                    {i > 0 && <button className="xbtn" aria-label={`Remove co-borrower ${i}`} onClick={() => set((d) => { d.urla.borrowers.splice(i, 1); })}>✕</button>}
                  </div>
                ))}
                {draft.urla.borrowers.length < 4 && <button className="btn sm" onClick={() => set((d) => { d.urla.borrowers.push(blankBorrower()); })}>Add co-borrower</button>}
              </fieldset>

              <fieldset><legend>Subject property</legend>
                <label className="fld wide"><span>Street</span><input value={draft.urla.property.street} onChange={(e) => set((d) => { d.urla.property.street = e.target.value; })} /></label>
                <label className="fld"><span>City</span><input value={draft.urla.property.city} onChange={(e) => set((d) => { d.urla.property.city = e.target.value; })} /></label>
                <label className="fld sm"><span>State</span><input maxLength={2} value={draft.urla.property.state} onChange={(e) => set((d) => { d.urla.property.state = e.target.value.toUpperCase(); })} /></label>
                <label className="fld sm"><span>ZIP</span><input value={draft.urla.property.zip} onChange={(e) => set((d) => { d.urla.property.zip = e.target.value; })} /></label>
                <label className="fld"><span>County</span><input value={draft.urla.property.county} onChange={(e) => set((d) => { d.urla.property.county = e.target.value; })} /></label>
                <label className="fld"><span>Occupancy</span><select value={draft.urla.property.occupancy} onChange={(e) => set((d) => { d.urla.property.occupancy = e.target.value; })}>{OCCUPANCY.map((o) => <option key={o}>{o}</option>)}</select></label>
                <label className="fld sm"><span>Units</span><select value={draft.urla.property.units} onChange={(e) => set((d) => { d.urla.property.units = e.target.value; })}>{["1", "2", "3", "4"].map((u) => <option key={u}>{u}</option>)}</select></label>
                {draft.purpose === "Purchase" && <label className="fld"><span>Sales price ($)</span><input inputMode="decimal" value={draft.urla.property.salesPrice} onChange={(e) => set((d) => { d.urla.property.salesPrice = money(e.target.value); })} /></label>}
                <label className="fld"><span>{draft.purpose === "Purchase" ? "Appraised / estimated value ($)" : "Estimated value ($)"}</span><input inputMode="decimal" value={draft.urla.property.value} onChange={(e) => set((d) => { d.urla.property.value = money(e.target.value); })} /></label>
              </fieldset>
            </div>

            {dup && <div className="tolbar warn"><span className="dot no">!</span><div><b>Possible duplicate</b><span>{dup.id} ({dup.borrower}) has the same borrower last name and property address.</span></div></div>}
            {problems.length > 0 && <ul className="incflags">{problems.map((p) => <li key={p} className="info"><b>Needed</b> {p}</li>)}</ul>}
            <div className="modalf">
              <button className="btn" onClick={() => { setDraft(null); setWarn([]); }}>Back</button>
              <button className="btn primary" disabled={problems.length > 0} onClick={() => { const l = register(draft); if (l) close(); }}>Register loan</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
