"use client";
/**
 * The 1003 screens. Nothing here knows about individual fields: everything is drawn from
 * URLA_SCHEMA in lib/domain/urlaSchema.ts, so the screens always match the field list and its checks.
 */
import { useState } from "react";
import type { Loan } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import { afterSubmission, getAt, getPath, listDef, shortName, urlaLockedReason, urlaNumbers } from "@/lib/domain/urla";
import {
  type Ctx, type FieldDef, type GroupDef, type ListDef, type SectionId, declarationFlags, instances, join, optsOf, resolve,
  sectionById, urlaIssues,
} from "@/lib/domain/urlaSchema";

type Act = (a: LoanAction) => boolean;
interface RCtx { act: Act; locked: boolean; errs: Map<string, string> }

/* ---------- a single field ---------- */
function Field({ f, path, c, r, compact }: { f: FieldDef; path: string; c: Ctx; r: RCtx; compact?: boolean }) {
  const [localErr, setLocalErr] = useState("");
  if (f.show && !f.show(c)) return null;
  const err = localErr || r.errs.get(path);
  const raw = f.kind === "calc" ? f.calc!(c) : getPath(c.u, path);
  const value = typeof raw === "string" ? raw : "";
  const commit = (v: string | boolean) => { if (v !== raw) r.act({ type: "setUrla", path, value: v }); };
  const commitText = (v: string) => { setLocalErr(""); commit(v.trim()); };
  const id = `f-${path}`;
  const cls = `${compact ? "" : "fld"}${f.wide ? " wide" : ""}${f.full ? " full" : ""}${err ? " bad" : ""}`;
  const label = compact ? null : <span>{f.label}</span>;
  const note = compact ? null : err ? <em className="ferr">{err}</em> : f.hint ? <em>{f.hint}</em> : null;
  const blurOnEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) (e.target as HTMLElement).blur(); };

  if (f.kind === "check") return (
    <label className={`chk${compact ? "" : " fldchk"}${f.full ? " full" : ""}`}>
      <input type="checkbox" checked={raw === true} disabled={r.locked} onChange={(e) => commit(e.target.checked)} aria-label={compact ? f.label : undefined} />
      {compact ? null : <span>{f.label}</span>}
    </label>
  );
  if (f.kind === "yn") return (
    <div className={`ynrow${err ? " bad" : ""}`}>
      <span className="ynq">{f.label}</span>
      <div className="yn" role="radiogroup" aria-label={f.label}>
        {(["No", "Yes"] as const).map((o) => (
          <label key={o} className={value === o ? "on" : ""}>
            <input type="radio" name={id} checked={value === o} disabled={r.locked} onChange={() => commit(o)} />{o}
          </label>
        ))}
      </div>
      {err && <em className="ferr">{err}</em>}
    </div>
  );
  if (f.kind === "calc") return compact ? <span className="calc num">{value}</span> : (
    <label className={`${cls} ro`}>{label}<input value={value} readOnly tabIndex={-1} />{note}</label>
  );
  if (f.kind === "select") {
    const opts = optsOf(f, c);
    const control = (
      <select id={id} className={compact ? `cellin${err ? " bad" : ""}` : undefined} value={value} disabled={r.locked} aria-label={compact ? f.label : undefined}
        aria-invalid={!!err} title={compact ? err : undefined} onChange={(e) => commit(e.target.value)}>
        <option value="">Select…</option>
        {value && !opts.includes(value) && <option value={value}>{value}</option>}
        {opts.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
    return compact ? control : <label className={cls} htmlFor={id}>{label}{control}{note}</label>;
  }
  if (f.kind === "textarea") return (
    <label className={cls} htmlFor={id}>{label}
      <textarea id={id} key={value} defaultValue={value} readOnly={r.locked} rows={8} onBlur={(e) => commit(e.target.value)} />{note}
    </label>
  );
  if (f.kind === "ssn") {
    const shown = value ? `***-**-${value}` : "";
    return (
      <label className={cls} htmlFor={id}>{label}
        <input id={id} key={value} defaultValue={shown} readOnly={r.locked} placeholder="123-45-6789" inputMode="numeric" aria-invalid={!!err}
          onFocus={(e) => { if (e.target.value === shown) e.target.select(); }}
          onBlur={(e) => {
            const v = e.target.value; if (v === shown) return;
            const d = v.replace(/\D/g, "");
            if (!d) return commitText("");
            if (d.length !== 9 && d.length !== 4) { setLocalErr("Enter the 9-digit SSN or ITIN."); return; }
            commitText(d.slice(-4)); e.target.value = `***-**-${d.slice(-4)}`;
          }} onKeyDown={blurOnEnter} />{note}
      </label>
    );
  }
  const input = (
    <input id={id} key={value} defaultValue={value} readOnly={r.locked} placeholder={f.placeholder ?? (f.kind === "date" ? "MM/DD/YYYY" : f.kind === "phone" ? "(312) 555-0100" : undefined)}
      inputMode={f.kind === "money" || f.kind === "pct" ? "decimal" : f.kind === "int" || f.kind === "zip" || f.kind === "last4" ? "numeric" : undefined}
      maxLength={f.kind === "state" ? 2 : f.kind === "last4" ? 4 : undefined}
      className={compact ? `cellin${f.kind === "money" ? " r num" : ""}${err ? " bad" : ""}` : undefined}
      aria-label={compact ? f.label : undefined} aria-invalid={!!err} title={compact ? err : undefined}
      onBlur={(e) => commitText(f.kind === "state" ? e.target.value.toUpperCase() : e.target.value)} onKeyDown={blurOnEnter} />
  );
  return compact ? input : (
    <label className={cls} htmlFor={id}>{label}{f.kind === "money" ? <span className="moneywrap"><span className="pre">$</span>{input}</span> : input}{note}</label>
  );
}

/* ---------- lists ---------- */
function List({ ld, path, c, r }: { ld: ListDef; path: string; c: Ctx; r: RCtx }) {
  const rows = (getAt(c.u, path) as Record<string, unknown>[]) ?? [];
  const def = listDef(path);
  const canAdd = !r.locked && def && rows.length < def.max;
  const add = canAdd ? <button className="btn" onClick={() => r.act({ type: "addUrlaRow", list: path })}>Add {ld.noun}</button> : null;
  const removable = (ri: number) => !r.locked && !(ld.minRows && rows.length <= ld.minRows) && !(def?.minKeep && ri < def.minKeep);
  const remove = (ri: number, name: string) => removable(ri) && (
    <button className="xbtn" aria-label={`Remove ${name}`} title={`Remove ${name}`} onClick={() => r.act({ type: "removeUrlaRow", list: path, index: ri })}>✕</button>
  );

  if (ld.layout === "cards") return (
    <>
      {rows.map((row, ri) => {
        const rc: Ctx = { ...c, row, ri };
        const title = ld.titleOf ? ld.titleOf(rc) : `${ld.noun} ${ri + 1}`;
        return (
          <div className="card2" key={ri}>
            <div className="card2h"><b>{title}</b>{remove(ri, title)}</div>
            <div className="form">{ld.cols.map((f) => <Field key={f.k} f={f} path={`${path}.${ri}.${f.k}`} c={rc} r={r} />)}</div>
            {ld.sub && (
              <>
                <h4 className="subh">{ld.sub.title}</h4>
                <List ld={ld.sub.list} path={`${path}.${ri}.${ld.sub.list.k}`} c={rc} r={r} />
              </>
            )}
          </div>
        );
      })}
      {!rows.length && <p className="muted" style={{ margin: "4px 0" }}>None listed.</p>}
      {add && <div className="actions">{add}</div>}
    </>
  );
  return (
    <>
      <div className="tw"><table className="dtable edit">
        <thead><tr>{ld.cols.map((f) => <th key={f.k} className={f.kind === "money" ? "r" : ""}>{f.label}</th>)}<th><span className="vh">Remove</span></th></tr></thead>
        <tbody>
          {rows.map((row, ri) => {
            const rc: Ctx = { ...c, row, ri };
            return (
              <tr key={ri} className={row.payoff === true ? "payoff" : ""}>
                {ld.cols.map((f) => <td key={f.k} className={f.kind === "money" ? "r" : ""}><Field f={f} path={`${path}.${ri}.${f.k}`} c={rc} r={r} compact /></td>)}
                <td className="r">{remove(ri, `${ld.noun} ${ri + 1}`)}</td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={ld.cols.length + 1} className="muted">None listed.</td></tr>}
        </tbody>
      </table></div>
      {add && <div className="actions">{add}</div>}
    </>
  );
}

/* ---------- a group (panel) ---------- */
function Group({ g, c, r }: { g: GroupDef; c: Ctx; r: RCtx }) {
  if (g.show && !g.show(c)) return null;
  const base = resolve(g.base, c.bi);
  const dnaPath = g.dna ? join(base, g.dna.k) : "";
  const dna = g.dna ? getPath(c.u, dnaPath) === true : false;
  const note = typeof g.note === "function" ? g.note(c) : g.note;
  const err = dnaPath ? r.errs.get(dnaPath) : undefined;
  return (
    <div className={`panel${err ? " badpanel" : ""}`}>
      <div className="grouph">
        <h3>{g.title}</h3>
        {g.dna && (
          <label className="chk dna"><input type="checkbox" checked={dna} disabled={r.locked} onChange={(e) => r.act({ type: "setUrla", path: dnaPath, value: e.target.checked })} />{g.dna.label}</label>
        )}
      </div>
      {note && !dna && <p className="savenote" style={{ margin: "0 0 10px" }}>{note}</p>}
      {err && <p className="ferr" style={{ margin: "0 0 10px" }}>{err}</p>}
      {!dna && g.fields && <div className="form">{g.fields.map((f) => <Field key={f.k} f={f} path={join(base, f.k)} c={c} r={r} />)}</div>}
      {!dna && g.list && <List ld={g.list} path={join(base, g.list.k)} c={c} r={r} />}
    </div>
  );
}

/* ---------- a whole section ---------- */
export default function UrlaSectionView({ loan: l, section, act, asOf }: { loan: Loan; section: SectionId; act: Act; asOf: Date }) {
  const s = sectionById(section);
  const lockedWhy = urlaLockedReason(l);
  const issues = urlaIssues(l, asOf).filter((x) => x.section === section);
  const r: RCtx = { act, locked: !!lockedWhy, errs: new Map(issues.map((x) => [x.path, x.message])) };
  const u = l.urla, multi = u.borrowers.length > 1;
  const perB = s.groups.filter((g) => g.per === "borrower"), loanG = s.groups.filter((g) => g.per !== "borrower");
  const flags = section === "s5" ? declarationFlags(l) : [];
  const n = urlaNumbers(l);
  const usd = (v: number) => "$" + Math.round(Math.abs(v)).toLocaleString("en-US");

  return (
    <>
      <div className="sectitle">{s.label.replace(/^[^.]+\. /, "")} <span>URLA {s.form}</span></div>
      {lockedWhy
        ? <p className="savenote lockednote">Read only. {lockedWhy}</p>
        : <p className="savenote">Changes save when you leave a field.{afterSubmission(l) ? " This file is with underwriting, so each change is logged in Activity." : ""} Sandbox: don&apos;t enter real borrower information.</p>}
      {s.intro && <p className="savenote">{s.intro}</p>}
      {issues.length > 0 && (
        <div className="tolbar warn"><span className="dot no" aria-hidden>!</span>
          <div><b>{issues.length} {issues.length === 1 ? "item" : "items"} to fix in this section</b>
            <ul className="issuelist">{issues.slice(0, 10).map((x, i) => <li key={i}>{x.message}</li>)}{issues.length > 10 && <li>…and {issues.length - 10} more, marked below.</li>}</ul></div></div>
      )}
      {flags.length > 0 && (
        <div className="tolbar warn"><span className="dot no" aria-hidden>!</span>
          <div><b>{flags.length} &quot;Yes&quot; {flags.length === 1 ? "answer needs" : "answers need"} a letter of explanation</b>
            <ul className="issuelist">{flags.map((f, i) => <li key={i}>{f.borrower}, question {f.k}</li>)}</ul></div></div>
      )}
      {(section === "s2" || section === "l4") && (
        <div className="statgrid">
          <div className="stat"><small>Liquid assets</small><b className="num">{usd(n.liquid)}</b><span>Excludes retirement</span></div>
          <div className={`stat ${n.cash > 0 && n.liquid < n.cash ? "risk" : "good"}`}><small>Cash {n.cash >= 0 ? "from" : "to"} borrower (L4)</small><b className="num">{usd(n.cash)}</b>
            <span>{n.cash > 0 ? (n.liquid >= n.cash ? "Covered by liquid assets" : "Not covered") : "No funds needed"}</span></div>
          <div className="stat"><small>Monthly debts counted</small><b className="num">{usd(n.debts)}</b></div>
          <div className={`stat ${n.back > 0.5 ? "risk" : n.back > 0.45 ? "soon" : "good"}`}><small>DTI</small><b className="num">{(n.back * 100).toFixed(1)}%</b><span>Housing ratio {(n.front * 100).toFixed(1)}%</span></div>
        </div>
      )}

      {perB.length > 0 && u.borrowers.map((b, bi) => {
        const c: Ctx = instances(l, perB[0])[bi];
        return (
          <div key={bi} className={multi ? "bblock" : ""}>
            {multi && (
              <div className="bhead"><b>{bi === 0 ? "Borrower" : `Additional borrower ${bi}`}: {shortName(b, bi)}</b>
                {section === "s1a" && bi > 0 && !r.locked && (
                  <button className="btn sm" onClick={() => { if (confirm(`Remove ${shortName(b, bi)} from the application?`)) act({ type: "removeUrlaRow", list: "borrowers", index: bi }); }}>Remove borrower</button>
                )}
              </div>
            )}
            {perB.map((g, gi) => <Group key={gi} g={g} c={c} r={r} />)}
          </div>
        );
      })}
      {section === "s1a" && !r.locked && u.borrowers.length < 4 && (
        <div className="actions"><button className="btn" onClick={() => act({ type: "addUrlaRow", list: "borrowers" })}>Add borrower (Additional Borrower form)</button></div>
      )}
      {loanG.map((g, gi) => <Group key={gi} g={g} c={{ l, u }} r={r} />)}
    </>
  );
}

/** Badge for the section menu: number of items to fix, or "!" for declaration flags or high DTI. */
export function urlaBadge(l: Loan, section: SectionId, asOf: Date): { text: string; cls: string } | null {
  const n = urlaIssues(l, asOf).filter((x) => x.section === section).length;
  if (n) return { text: String(n), cls: "late" };
  if (section === "s5" && declarationFlags(l).length) return { text: "!", cls: "warn" };
  if (section === "s2" && urlaNumbers(l).back > 0.5) return { text: "DTI", cls: "warn" };
  return null;
}
