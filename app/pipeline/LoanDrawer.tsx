"use client";

import { useEffect, useRef, useState } from "react";
import type { CondGroup, Condition, Loan } from "@/lib/los/types";
import { cutLabel, diff, fmt, fmtW, money, plural, rel, toDate } from "@/lib/domain/calendar";
import { STAGES, S, closedOut, isComplete, isND, isNOI, slaOf, stagesFor } from "@/lib/domain/stages";
import { type Ctx, ageOf, cdWaitEnds, icd, icdChecklist, turn, uploaded } from "@/lib/domain/pipeline";
import { ICD_ITEM_LABEL, check, type IcdItem, type LoanAction } from "@/lib/domain/actions";
import { SideChip, StageBar } from "./Pipeline";
import UrlaSectionView from "./Urla";
import LoanPricing, { pricingBadge } from "./LoanPricing";
import LoanCompliance, { complianceBadge } from "./LoanCompliance";
import LoanFees, { feesBadge } from "./LoanFees";
import LoanCredit, { creditBadge } from "./LoanCredit";
import LoanAus, { ausBadge } from "./LoanAus";
import LoanIncome, { incomeBadge } from "./LoanIncome";
import LoanDocPackages, { packagesBadge } from "./LoanDocPackages";
import { exportMismo } from "@/lib/los/mismo";
import { downloadText } from "./NewLoan";
import LoanDocuments, { uploadWith } from "./LoanDocuments";
import LoanChat, { viewerSide } from "./LoanChat";
import { chatThread, unreadCount } from "@/lib/domain/chat";
import type { useViewer } from "./viewer";
import { newCount } from "@/lib/domain/docs";
type Viewer = ReturnType<typeof useViewer>;
import { URLA_SCHEMA, declarationFlags, urlaIssues, type SectionId } from "@/lib/domain/urlaSchema";
import { urlaNumbers } from "@/lib/domain/urla";

const GROUP_NAME: Record<CondGroup, string> = { PTD: "Prior to docs", PTF: "Prior to funding", PTP: "Prior to purchase" };
const STATUS_ORDER: Record<Condition["status"], number> = { Rejected: 0, Outstanding: 1, Uploaded: 2, Submitted: 3, "Under review": 4, Cleared: 5 };
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.tif,.tiff";
const INVOICE_ITEMS: { item: IcdItem; key: "appraisal" | "credit" | "title" }[] = [
  { item: "inv:appraisal", key: "appraisal" }, { item: "inv:credit", key: "credit" }, { item: "inv:title", key: "title" },
];
type Act = (a: LoanAction) => boolean;

const timeLabel = (iso: string) => {
  const [d, t] = iso.split("T");
  if (!t) return fmt(toDate(d));
  const [h, m] = t.split(":").map(Number);
  return `${fmt(toDate(d))}, ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

function Upload({ label, what, onFile, small, primary }: { label: string; what: string; onFile: (file: File) => void; small?: boolean; primary?: boolean }) {
  return (
    <label className={`btn filelabel${small ? " sm" : ""}${primary ? " primary" : ""}`}>
      {label}
      <input type="file" accept={ACCEPT} aria-label={`${label}: ${what}`}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
    </label>
  );
}

type Tab = "overview" | "conditions" | "chat" | "documents" | "activity" | "pricing" | "fees" | "compliance" | "credit" | "aus" | "income" | "packages" | SectionId;

export default function LoanDrawer({ loan: l, ctx, viewer, onClose, act }: { loan: Loan; ctx: Ctx; viewer: Viewer; onClose: () => void; act: Act }) {
  const nNew = newCount(viewer.role, l, viewer.seen);
  const chatAll = chatThread(l).length, chatNew = unreadCount(l.id, chatThread(l), viewerSide(viewer), viewer.seen);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLElement>(null);
  const [tab, setTabState] = useState<Tab>("overview");
  const setTab = (t: Tab) => { setTabState(t); bodyRef.current?.scrollTo({ top: 0 }); };
  // Focus the close button once when the loan opens (not after every save: that made Enter in a field press "close").
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const t = turn(l), m = icd(l, ctx), today = ctx.now.day, locked = closedOut(l);
  const ready = uploaded(l);
  const submitTo = ready.every((x) => x.group === "PTP") ? "purchase review" : "underwriting";
  const submit = () => act({ type: "submitConditions" });
  const openN = l.conditions.filter((c) => c.status !== "Cleared").length;
  const issues = urlaIssues(l, today);

  const NAV: { g: string; items: { id: Tab; label: string; badge?: { text: string; cls: string } | null }[] }[] = [
    { g: "Loan file", items: [
      { id: "overview", label: "Overview" },
      { id: "conditions", label: "Conditions", badge: openN ? { text: String(openN), cls: ready.length || l.conditions.some((c) => c.status === "Outstanding" || c.status === "Rejected") ? "acc" : "" } : null },
      { id: "chat", label: "Chat", badge: chatNew ? { text: `${chatNew} new`, cls: "acc" } : chatAll ? { text: String(chatAll), cls: "" } : null },
      { id: "documents", label: "Documents", badge: nNew ? { text: `${nNew} new`, cls: "acc" } : l.docs.length ? { text: String(l.docs.length), cls: "" } : null },
      { id: "activity", label: "Activity" },
    ] },
    { g: "Loan tools", items: [{ id: "pricing", label: "Pricing", badge: pricingBadge(l, ctx) }, { id: "fees", label: "Fees", badge: feesBadge(l, ctx) }, { id: "compliance", label: "Compliance", badge: complianceBadge(l, ctx) }, { id: "credit", label: "Credit", badge: creditBadge(l, ctx) }, { id: "aus", label: "AUS (DU / LPA)", badge: ausBadge(l) }, { id: "income", label: "Income calculator", badge: incomeBadge(l) }, { id: "packages", label: "Doc packages (DocMagic)", badge: packagesBadge(l, ctx, viewer.role) }] },
    ...(["borrower", "lender"] as const).map((part) => ({
      g: part === "borrower" ? "1003: Borrower Information" : "1003: Lender Loan Information",
      items: URLA_SCHEMA.filter((s) => s.part === part).map((s) => {
        const n = issues.filter((x) => x.section === s.id).length;
        const badge = n ? { text: String(n), cls: "late" }
          : s.id === "s5" && declarationFlags(l).length ? { text: "!", cls: "warn" }
          : s.id === "s2" && urlaNumbers(l).back > 0.5 ? { text: "DTI", cls: "warn" } : null;
        return { id: s.id as Tab, label: s.label, badge };
      }),
    })),
  ];

  const banner = (
    <div className={`turnbanner ${isNOI(l) ? "noi" : t.key === "you" ? "you" : ""}`}>
      <div><div className="who">{t.label}</div><div className="what">{t.detail}</div></div>
      {!locked && ready.length > 0 && <button className="btn primary go" onClick={submit}>Submit conditions ({ready.length})</button>}
    </div>
  );

  let body: React.ReactNode;
  if (tab === "overview") body = (
    <>
      {banner}
      {l.side && (
        <div className="panel">
          <h3>{l.side.type} · {fmtW(toDate(l.side.date))}</h3>
          <p style={{ margin: 0 }}>{l.side.reason}</p>
          {l.side.due && <p className="muted" style={{ margin: "6px 0 0" }}>Response due {fmtW(toDate(l.side.due))} ({rel(diff(toDate(l.side.due), today))})</p>}
        </div>
      )}
      <div className="panel"><h3>Key dates</h3><KeyDates l={l} ctx={ctx} goPricing={() => setTab("pricing")} /></div>
      {m && (
        <div className={`panel icd sev-${m.sev}`}>
          <h3>Initial Closing Disclosure</h3>
          <p className="icd-head">{m.head}</p>
          <div className="icps">
            {m.orderBy && <div className="icp"><small>Order by</small><b>{fmtW(m.orderBy)}</b><div className="ch">{cutLabel(ctx.settings.icdCutoffMins)}</div></div>}
            <div className="icp"><small>Send by</small><b>{fmtW(m.sendBy)}</b></div>
            <div className="icp"><small>Borrower receives by</small><b>{fmtW(m.recBy)}</b></div>
            <div className="icp"><small>Closing</small><b>{fmtW(toDate(l.closing!))}</b></div>
          </div>
          {!m.selfSend && !["ordered", "sent"].includes(m.state) && <IcdSignoff l={l} ctx={ctx} act={act} goPricing={() => setTab("pricing")} />}
        </div>
      )}
      <div className="panel"><h3>Status tracker</h3><Timeline l={l} ctx={ctx} /></div>
    </>
  );
  else if (tab === "conditions") body = (
    <>
      {banner}
      <div className="panel">
        <div className="condhead">
          <h3>Conditions</h3>
          {!locked && l.conditions.some((c) => c.status !== "Cleared") && (
            <>
              <span className="muted">{ready.length ? `${plural(ready.length, "condition")} uploaded, not sent yet` : "Upload documents, then submit"}</span>
              <button className="btn primary" disabled={!ready.length} onClick={submit}>Submit conditions{ready.length ? ` (${ready.length})` : ""}</button>
            </>
          )}
        </div>
        {!l.conditions.length ? <p className="muted" style={{ margin: 0 }}>Conditions appear once underwriting approves the loan.</p> : (
          <>
            {(["PTD", "PTF", "PTP"] as CondGroup[]).filter((g) => l.conditions.some((c) => c.group === g)).map((g) => {
              const cs = l.conditions.filter((c) => c.group === g).sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
              const cleared = cs.filter((c) => c.status === "Cleared").length;
              return (
                <div key={g}>
                  <div className="grp">{GROUP_NAME[g]} · {cleared} of {cs.length} cleared</div>
                  {cs.map((c) => <CondRow key={c.id} c={c} loanId={l.id} locked={locked} act={act} />)}
                </div>
              );
            })}
            {!locked && ready.length > 0 && (
              <div className="submitbar">
                <span>{plural(ready.length, "condition")} uploaded, not sent yet</span>
                <button className="btn primary" onClick={submit}>Submit conditions ({ready.length}) to {submitTo}</button>
              </div>
            )}
            <p className="sbxnote">Sandbox: only the file name is recorded. Files aren&apos;t stored. Changes are saved in this browser.</p>
          </>
        )}
      </div>
    </>
  );
  else if (tab === "activity") body = <Activity l={l} />;
  else if (tab === "chat") body = <LoanChat loan={l} viewer={viewer} act={act} today={ctx.now.day} go={(t) => setTab(t as Tab)} />;
  else if (tab === "documents") body = <LoanDocuments loan={l} act={act} viewer={viewer} go={(t) => setTab(t as Tab)} />;
  else if (tab === "credit") body = <LoanCredit loan={l} ctx={ctx} act={act} go={(t) => setTab(t as Tab)} />;
  else if (tab === "packages") body = <LoanDocPackages loan={l} ctx={ctx} act={act} viewer={viewer} go={(t) => setTab(t as Tab)} />;
  else if (tab === "income") body = <LoanIncome loan={l} ctx={ctx} act={act} go={(t) => setTab(t as Tab)} />;
  else if (tab === "aus") body = <LoanAus loan={l} ctx={ctx} act={act} go={(t) => setTab(t as Tab)} />;
  else if (tab === "fees") body = <LoanFees loan={l} ctx={ctx} act={act} go={(t) => setTab(t as Tab)} />;
  else if (tab === "compliance") body = <LoanCompliance loan={l} ctx={ctx} act={act} go={(t) => setTab(t as Tab)} />;
  else if (tab === "pricing") body = <LoanPricing loan={l} ctx={ctx} act={act} go={(t) => setTab(t as Tab)} />;
  else body = <UrlaSectionView loan={l} section={tab} act={act} asOf={today} />;

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer wide" role="dialog" aria-modal="true" aria-labelledby="dtitle" ref={bodyRef}>
        <div className="dlayout">
          <nav className="lnav" aria-label="Loan sections">
            {NAV.map((g) => (
              <div key={g.g}>
                <h4>{g.g}</h4>
                {g.items.map((it) => (
                  <button key={it.id} aria-current={tab === it.id ? "page" : undefined} onClick={() => setTab(it.id)}>
                    <span>{it.label}</span>{it.badge && <span className={`nb ${it.badge.cls}`}>{it.badge.text}</span>}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="dmain">
            <div className="dh">
              <div className="dh-top">
                <div>
                  <SideChip l={l} />
                  <h2 id="dtitle">{l.borrower}</h2>
                  <div className="meta">
                    <span className="mono">{l.id}</span><span>{l.channel}</span><span>{l.purpose}</span>
                    <span>{l.program}</span><span>{money(l.amount)} at {l.rate.toFixed(3)}%</span><span>LO {l.loanOfficer}</span>
                  </div>
                </div>
                <div className="dhact">
                  <button className="btn sm" title="Download this loan as a MISMO 3.4 file (the 1003 data TPO Layer keeps)" onClick={() => downloadText(exportMismo(l), `${l.id} MISMO 3.4.xml`, "application/xml")}>Export MISMO 3.4</button>
                  <button ref={closeBtn} className="x" onClick={onClose} aria-label="Close loan">✕</button>
                </div>
              </div>
              <div style={{ marginTop: 12 }}><StageBar l={l} /></div>
              <label className="navsel"><span>Section</span>
                <select value={tab} onChange={(e) => setTab(e.target.value as Tab)} aria-label="Loan section">
                  {NAV.map((g) => <optgroup key={g.g} label={g.g}>{g.items.map((it) => <option key={it.id} value={it.id}>{it.label}{it.badge ? ` (${it.badge.text})` : ""}</option>)}</optgroup>)}
                </select>
              </label>
            </div>
            <div className="db">{body}</div>
          </div>
        </div>
      </aside>
    </>
  );
}

function CondRow({ c, loanId, locked, act }: { c: Condition; loanId: string; locked: boolean; act: Act }) {
  const [open, setOpen] = useState(c.status === "Rejected");
  const [draft, setDraft] = useState("");
  const mine = c.status === "Outstanding" || c.status === "Rejected";
  const canUpload = !locked && (mine || c.status === "Uploaded");
  const waiting = mine ? "Waiting on you" : c.status === "Uploaded" ? "Uploaded, not sent: press Submit conditions" : c.status === "Cleared" ? "Done" : "Waiting on underwriting";
  return (
    <div className={`cond ${c.status === "Rejected" ? "rejected" : mine ? "needs" : ""}`}>
      <span className={`st st-${c.status.split(" ")[0]}`}>{c.status}</span>
      <span className="ctext">{c.text}<small>Updated {fmt(toDate(c.updated))} · {waiting}</small></span>
      <span className="cactions">
        {canUpload && <Upload label={c.status === "Uploaded" ? "Add file" : "Upload"} what={c.text} primary={mine}
          onFile={(f) => uploadWith(loanId, f, act, (file) => ({ type: "uploadCondition", condId: c.id, fileName: f.name, file }))} />}
        <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Messages{c.messages.length ? ` (${c.messages.length})` : ""}</button>
      </span>
      {c.status === "Rejected" && c.reason && <div className="reason"><b>Rejected:</b> {c.reason}</div>}
      {c.docs.length > 0 && <div className="docs">{c.docs.map((d, i) => <span key={i} className="docchip">{d}</span>)}</div>}
      {open && (
        <div className="thread">
          {c.messages.length ? c.messages.map((m, i) => (
            <div key={i} className="msg"><b>{m.from}</b><time>{timeLabel(m.at)}</time><div>{m.text}</div></div>
          )) : <div className="msg muted">No messages yet. Questions go straight to the underwriter on this condition.</div>}
          {!locked && (
            <form className="msgform" onSubmit={(e) => { e.preventDefault(); if (act({ type: "message", condId: c.id, text: draft })) setDraft(""); }}>
              <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Message the underwriter about this condition" aria-label={`Message about: ${c.text}`} maxLength={1000} />
              <button className="btn" type="submit">Send</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

function IcdSignoff({ l, ctx, act, goPricing }: { l: Loan; ctx: Ctx; act: Act; goPricing: () => void }) {
  const items = icdChecklist(l, ctx);
  const blocked = check(l, { type: "orderIcd" }, ctx);
  const actionFor = (key: string) => {
    if (key === "taxes" && !l.req.taxes) return <Upload small label="Upload" what={ICD_ITEM_LABEL.taxes} onFile={(f) => uploadWith(l.id, f, act, (file) => ({ type: "uploadIcdItem", item: "taxes", fileName: f.name, file }))} />;
    if (key === "hoi" && !l.req.hoi) return <Upload small label="Upload" what={ICD_ITEM_LABEL.hoi} onFile={(f) => uploadWith(l.id, f, act, (file) => ({ type: "uploadIcdItem", item: "hoi", fileName: f.name, file }))} />;
    if (key === "lock" && !items.find((x) => x.key === "lock")!.ok)
      return <button className="btn sm" onClick={goPricing}>{l.lock ? "Extend in Pricing" : "Lock in Pricing"}</button>;
    return null;
  };
  return (
    <>
      <h3>Sign-off before ordering</h3>
      <div className="checks">
        {items.map((it) => (
          <div key={it.key}>
            <span className={`dot ${it.ok ? "ok" : "no"}`} aria-hidden>{it.ok ? "✓" : "✕"}</span>
            <span className="grow"><b>{it.label}</b>{it.detail}
              {it.key === "inv" && !it.ok && (
                <span style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                  {INVOICE_ITEMS.filter((x) => !l.req.invoices[x.key]).map((x) => (
                    <Upload key={x.item} small label={`Upload ${x.key} invoice`} what={ICD_ITEM_LABEL[x.item]} onFile={(f) => uploadWith(l.id, f, act, (file) => ({ type: "uploadIcdItem", item: x.item, fileName: f.name, file }))} />
                  ))}
                </span>
              )}
            </span>
            <span className="ca">{actionFor(it.key)}</span>
          </div>
        ))}
      </div>
      <div className="icdfoot">
        <span>{blocked ?? "Everything is signed off. The disclosure desk can prepare the ICD."}</span>
        <button className="btn primary" disabled={!!blocked} onClick={() => act({ type: "orderIcd" })}>Order ICD</button>
      </div>
    </>
  );
}

function KeyDates({ l, ctx, goPricing }: { l: Loan; ctx: Ctx; goPricing: () => void }) {
  const today = ctx.now.day;
  const items: { k: string; v: string; s: string; cls: string; lock?: boolean }[] = [];
  const closing = l.closing ? toDate(l.closing) : null;
  if (l.stage < S.FUNDED) {
    if (l.lockExpires) {
      const lock = toDate(l.lockExpires), n = diff(lock, today);
      const before = closing && lock < closing;
      items.push({ k: "Lock expires", v: fmtW(lock), s: n < 0 ? `Expired ${plural(-n, "day")} ago` : before ? `${rel(n)} · before closing` : rel(n),
        cls: n < 0 || before ? "risk" : n <= ctx.settings.lockAlertDays ? "soon" : "good", lock: true });
    } else if (l.stage >= 2) items.push({ k: "Rate lock", v: "Floating", s: "Not locked", cls: "soon", lock: true });
    if (l.appraisalReceived) items.push({ k: "Appraisal", v: "Received", s: fmt(toDate(l.appraisalReceived)), cls: "good" });
    else if (l.appraisalDue) { const n = diff(toDate(l.appraisalDue), today); items.push({ k: "Appraisal due", v: fmtW(toDate(l.appraisalDue)), s: n < 0 ? `Late by ${plural(-n, "day")}` : rel(n), cls: n < 0 ? "risk" : n <= 2 ? "soon" : "" }); }
    if (l.cdSent) { const w = cdWaitEnds(l)!, n = diff(w, today); items.push({ k: "CD waiting period ends", v: fmtW(w), s: `CD sent ${fmt(toDate(l.cdSent))} · ${n <= 0 ? "met" : rel(n)}`, cls: closing && w > closing ? "risk" : n <= 0 ? "good" : "" }); }
    if (closing) { const n = diff(closing, today); items.push({ k: "Closing", v: fmtW(closing), s: rel(n), cls: l.stage < S.CTC && n <= 3 ? "risk" : "" }); }
  } else {
    if (closing) items.push({ k: "Closed", v: fmtW(closing), s: rel(diff(closing, today)), cls: "good" });
    items.push({ k: "Funded", v: fmtW(toDate(l.stageEntered[S.FUNDED])), s: "", cls: "good" });
    if (isND(l)) items.push(l.stage === S.PURCHASED
      ? { k: "Purchased", v: fmtW(toDate(l.stageEntered[S.PURCHASED])), s: "", cls: "good" }
      : { k: "Purchase", v: "Pending", s: `Target within ${STAGES[S.FUNDED].ndSla} days of funding`, cls: "" });
  }
  const canLock = !closedOut(l) && l.stage < S.FUNDED;
  return (
    <div className="keydates">
      {items.map((x) => (
        <div key={x.k} className={`kd ${x.cls}`}>
          <small>{x.k}</small><b>{x.v}</b><span>{x.s}</span>
          {x.lock && canLock && <div><button className="btn sm" onClick={goPricing}>{l.lock ? "Lock details" : "Price and lock"}</button></div>}
        </div>
      ))}
    </div>
  );
}

function Activity({ l }: { l: Loan }) {
  const ev = [
    ...stagesFor(l).slice(0, l.stage + 1).map((s, i) => ({ at: l.stageEntered[i], text: `Moved to ${s.name}`, o: i })),
    ...l.activity.map((a, i) => ({ at: a.at, text: a.text, o: 100 + i })),
  ].filter((e, i, all) => !(e.o < 100 && all.some((x) => x.o >= 100 && x.text === e.text)));
  ev.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.o - a.o));
  return (
    <div className="panel">
      <h3>Activity</h3>
      <div className="actlist">{ev.map((e, i) => <div key={i}><time>{timeLabel(e.at)}</time><span>{e.text}</span></div>)}</div>
    </div>
  );
}

function Timeline({ l, ctx }: { l: Loan; ctx: Ctx }) {
  return (
    <div className="tl">
      {stagesFor(l).map((s, i) => {
        const state = i < l.stage ? "done" : i === l.stage ? "cur" : "fut";
        const stop = i === l.stage && !!l.side;
        const sla = slaOf(l, i);
        let days: number | null = null;
        if (i < l.stage) days = diff(toDate(l.stageEntered[i + 1]), toDate(l.stageEntered[i]));
        if (i === l.stage && !isComplete(l)) days = diff(closedOut(l) ? toDate(l.side!.date) : ctx.now.day, toDate(l.stageEntered[i]));
        const a = ageOf(days, sla, ctx);
        const w = days == null || !sla ? 0 : Math.min(1, days / (sla * 2)) * 100;
        return (
          <div key={s.name} className={`tlr ${state}${stop ? " stop" : ""}`}>
            <span className="pt" />
            <span className="nm">{s.name}{stop && <span style={{ color: "var(--late)", fontWeight: 700 }}> · {l.side!.type}</span>}</span>
            <span className="dt">{state === "fut" ? "—" : fmt(toDate(l.stageEntered[i]))}</span>
            {state === "fut" || days == null || !sla ? <span /> : (
              <div className="barwrap" title={`${plural(days, "day")} · target ${sla}`}>
                <div className="bar"><i className={a === "none" ? "ok" : a} style={{ width: `${Math.max(w, 4)}%` }} /><u /></div>
                <span className="ch">{plural(days, "day")}{i === l.stage ? " so far" : ""} · target {sla}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
