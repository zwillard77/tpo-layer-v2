"use client";

import { chatThread, unreadCount } from "@/lib/domain/chat";
import { viewerSide } from "./LoanChat";
import { clearFiles } from "@/lib/los/docStore";
import { useViewer } from "./viewer";
import { usePartner } from "./partnerSetup";
import NewLoan from "./NewLoan";
import type { NewLoanDraft } from "@/lib/los/register";
import { ROLE_LABEL, type Role } from "@/lib/domain/docs";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Disclosure, LenderSettings, Loan, Partner } from "@/lib/los/types";
import { countBiz, deskBiz, diff, fmt, money, nowCT, plural, rel, toDate, type Now } from "@/lib/domain/calendar";
import { STAGES, S, closedOut, isComplete, isND, slaOf, stagesFor } from "@/lib/domain/stages";
import {
  type Ctx, ageOf, daysInStage, filters, icd, icdChecklist, icdNeedsAction, icdRank, openConds,
  reasons, rejectedConds, turn, urgency,
} from "@/lib/domain/pipeline";
import LoanDrawer from "./LoanDrawer";
import { useMockLosSession } from "@/lib/los/browserMock";
import { usePricingConfig } from "@/lib/pricing/store";
import type { LoanAction } from "@/lib/domain/actions";

const DISC_COLOR: Record<Disclosure, string> = {
  "Not disclosed": "var(--muted)", "LE sent, awaiting signature": "var(--warn)", "LE signed": "var(--ok)",
  "Re-disclosure needed": "var(--late)", "Revised LE sent": "var(--lender)", "CD sent, awaiting signature": "var(--warn)", "CD signed": "var(--ok)",
};
const SIDES = ["Notice of Incomplete", "Withdrawn", "Denied", "Cancelled"];
type SortKey = "urgency" | "name" | "stage" | "days" | "icd" | "lock" | "close" | "amount";

export default function Pipeline({ loans: baseLoans, settings, partner, initialNow }: {
  loans: Loan[]; settings: LenderSettings; partner: Partner; initialNow: { day: string; mins: number };
}) {
  const [now, setNow] = useState<Now>({ day: toDate(initialNow.day), mins: initialNow.mins });
  useEffect(() => { const t = setInterval(() => setNow(nowCT()), 60_000); return () => clearInterval(t); }, []);
  const { config: pricing } = usePricingConfig(now.day);
  const ctxPartner = usePartner(partner).partner;
  const ctx: Ctx = useMemo(() => ({ now, settings, partner: ctxPartner, pricing }), [now, settings, ctxPartner, pricing]);
  const los = useMockLosSession(baseLoans);
  const loans = los.loans;
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);
  const viewer = useViewer();
  const act = (loanId: string, action: LoanAction): boolean => {
    const r = los.act(loanId, { ...action, as: viewer.role }, { ...ctx, now: nowCT() });
    if (!r.ok) setToast({ text: r.error, bad: true });
    else if (action.type !== "setUrla") setToast({ text: r.note }); // field edits save quietly
    return r.ok;
  };

  const [view, setView] = useState<"table" | "board">("table");
  const [filterId, setFilterId] = useState("all");
  const [qName, setQName] = useState("");
  const [qNum, setQNum] = useState("");
  const [stage, setStage] = useState("any");
  const [prod, setProd] = useState("any");
  const [disc, setDisc] = useState("any");
  const [side, setSide] = useState("any");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "urgency", dir: -1 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [newLoan, setNewLoan] = useState(false);
  const register = (d: NewLoanDraft): Loan | null => {
    const r = los.register(d, { ...ctx, now: nowCT() });
    if (!r.ok) { setToast({ text: r.error, bad: true }); return null; }
    setToast({ text: `${r.note} Next: disclosures, credit and pricing.` });
    setOpenId(r.loan.id);
    return r.loan;
  };

  const FILTERS = useMemo(() => filters(ctx), [ctx]);
  const today = now.day;

  const visible = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filterId)!;
    const n = qName.trim().toLowerCase(), num = qNum.trim().toLowerCase().replace(/\s/g, "");
    // searching or picking a side status reaches closed-out loans even under "All active"
    const bypass = f.id === "all" && (n || num || side !== "any" || stage !== "any");
    const key: Record<SortKey, (l: Loan) => number | string> = {
      urgency: (l) => urgency(l, ctx), name: (l) => l.borrower.toLowerCase(), stage: (l) => l.stage,
      days: (l) => daysInStage(l, ctx) ?? -1, icd: (l) => icdRank(l, ctx),
      lock: (l) => l.lockExpires ?? "9999", close: (l) => l.closing ?? "9999", amount: (l) => l.amount,
    };
    return loans
      .filter((l) => (bypass ? true : f.test(l)))
      .filter((l) => !n || l.borrower.toLowerCase().includes(n))
      .filter((l) => !num || l.id.toLowerCase().includes(num))
      .filter((l) => stage === "any" || l.stage === +stage)
      .filter((l) => prod === "any" || l.program === prod)
      .filter((l) => disc === "any" || l.disclosure === disc)
      .filter((l) => side === "any" || (side === "none" ? !l.side : l.side?.type === side))
      .sort((a, b) => { const x = key[sort.key](a), y = key[sort.key](b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [loans, FILTERS, filterId, qName, qNum, stage, prod, disc, side, sort, ctx]);

  const active = loans.filter((l) => !isComplete(l) && !closedOut(l));
  const yours = active.filter((l) => turn(l).key === "you").length;
  const queue = loans.filter((l) => reasons(l, ctx).length).sort((a, b) => urgency(b, ctx) - urgency(a, ctx));
  const programs = [...new Set(loans.map((l) => l.program))].sort();
  const anySelect = stage !== "any" || prod !== "any" || disc !== "any" || side !== "any";
  const open = openId ? loans.find((l) => l.id === openId) ?? null : null;

  const th = (key: SortKey, label: string) => {
    const on = sort.key === key;
    return (
      <th scope="col" aria-sort={on ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
        <button onClick={() => setSort(on ? { key, dir: (sort.dir * -1) as 1 | -1 } : { key, dir: key === "urgency" || key === "amount" ? -1 : 1 })}>
          {label} {on ? (sort.dir > 0 ? "▲" : "▼") : ""}
        </button>
      </th>
    );
  };

  return (
    <>
      <header className="top">
        <div className="wrap">
          <div className="brand">
            <div className="mark" aria-hidden>CR</div>
            <div><b>Cobalt Ridge Wholesale</b><small>Partner portal</small></div>
          </div>
          <span className="proto">Sandbox · synthetic data</span>
          {los.changeCount > 0 && (
            <button className="btn sm" onClick={() => { if (confirm(`Undo all ${los.changeCount} of your sandbox changes and restore the sample loans?`)) { los.reset(); clearFiles(); viewer.resetSeen(); setOpenId(null); setToast({ text: "Sample loans restored." }); } }}>
              Reset sample data ({los.changeCount})
            </button>
          )}
          <div className="me"><button className="btn primary" onClick={() => setNewLoan(true)}>New loan</button><Link className="btn" href="/pricing">Quick Pricer</Link><Link className="btn" href="/admin/pricing">Lender pricing</Link><Link className="btn" href="/admin/partners">Partner setup</Link>
            <label className="rolesw" title="Sandbox only: switch sides to try the underwriter's document review">Viewing as
              <select value={viewer.role} onChange={(e) => viewer.setRole(e.target.value as Role)} aria-label="Viewing as">{(["broker", "uw"] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
            {viewer.role === "uw" ? <><span>Sam Patel · Underwriter, Cobalt Ridge Wholesale</span><div className="av uw" aria-hidden>SP</div></>
              : <><span>Dana Ortiz · Processor, {partner.name}</span><div className="av" aria-hidden>DO</div></>}</div>
        </div>
      </header>

      <main className="wrap">
        <h1>Pipeline</h1>
        <p className="sub">{active.length} active loans · {money(active.reduce((s, l) => s + l.amount, 0))} in volume · your move on {yours}</p>

        <section className="queue" aria-labelledby="qh">
          <div className="queue-h">
            <h2 id="qh">Needs my action</h2><span className="count">{plural(queue.length, "loan")}</span>
            <span className="hint">Most urgent first. Open a loan to act.</span>
          </div>
          <div className="qgrid">
            {queue.slice(0, 6).map((l) => (
              <button key={l.id} className="qcard" onClick={() => setOpenId(l.id)}>
                <span className="qtop"><b>{l.borrower}</b><span className="mono">{l.id}</span></span>
                {reasons(l, ctx).slice(0, 2).map((r, i) => (
                  <span key={i} className="qreason" style={{ "--sev": `var(--${r.sev})` } as React.CSSProperties}>{r.text}</span>
                ))}
                <span className="ch">{STAGES[l.stage].name} · {l.channel}</span>
              </button>
            ))}
            {queue.length > 6 && (
              <button className="qcard qmore" onClick={() => { setFilterId("action"); setSort({ key: "urgency", dir: -1 }); }}>
                See all {queue.length} in the pipeline
              </button>
            )}
          </div>
        </section>

        <div className="toolbar">
          <div className="seg" role="group" aria-label="View">
            <button aria-pressed={view === "table"} onClick={() => setView("table")}>Table</button>
            <button aria-pressed={view === "board"} onClick={() => setView("board")}>Board by stage</button>
          </div>
          <label className="search"><input type="search" placeholder="Search by borrower name" aria-label="Search by borrower name" value={qName} onChange={(e) => setQName(e.target.value)} /></label>
          <label className="search"><input type="search" placeholder="Search by loan number" aria-label="Search by loan number" value={qNum} onChange={(e) => setQNum(e.target.value)} /></label>
        </div>

        <div className="filters">
          <Sel label="Stage" value={stage} onChange={setStage} options={[["any", "Any stage"], ...STAGES.map((s, i) => [String(i), s.name] as [string, string])]} />
          <Sel label="Product type" value={prod} onChange={setProd} options={[["any", "Any product"], ...programs.map((p) => [p, p] as [string, string])]} />
          <Sel label="Disclosures" value={disc} onChange={setDisc} options={[["any", "Any status"], ...Object.keys(DISC_COLOR).map((d) => [d, d] as [string, string])]} />
          <Sel label="Side status" value={side} onChange={setSide} options={[["any", "Any"], ["none", "None (on track)"], ...SIDES.map((s) => [s, s] as [string, string])]} />
          {anySelect && <button className="btn" onClick={() => { setStage("any"); setProd("any"); setDisc("any"); setSide("any"); }}>Clear filters</button>}
        </div>

        <div className="chips" role="group" aria-label="Saved filters">
          {FILTERS.map((f) => (
            <button key={f.id} className="chip" aria-pressed={filterId === f.id} onClick={() => setFilterId(f.id)}>
              {f.label}<span className="n">{loans.filter(f.test).length}</span>
            </button>
          ))}
        </div>

        {view === "table" ? (
          <div className="tablebox">
            {!visible.length ? <div className="empty">No loans match this filter.</div> : (
              <table className="pipe">
                <thead><tr>
                  {th("name", "Borrower")}{th("stage", "Stage")}{th("days", "Days in stage")}<th>Whose turn</th><th>Disclosures</th>
                  {th("lock", "Lock expires")}{th("close", "Closing")}{th("icd", "Initial CD")}<th>Conditions</th>{th("amount", "Amount")}<th>Channel · LO</th>
                </tr></thead>
                <tbody>
                  {visible.map((l) => {
                    const m = icdNeedsAction(l, ctx) ? icd(l, ctx) : null;
                    return (
                      <tr key={l.id} tabIndex={0} onClick={() => setOpenId(l.id)} onKeyDown={(e) => e.key === "Enter" && setOpenId(l.id)}
                        className={closedOut(l) ? "closed" : m ? `icd-${m.sev === "late" ? "late" : "warn"}` : ""}>
                        <td className="borrower"><b>{l.borrower}</b><span className="mono">{l.id}</span>{(() => { const n = unreadCount(l.id, chatThread(l), viewerSide(viewer), viewer.seen); return n ? <span className="chatnew">{n} new message{n === 1 ? "" : "s"}</span> : null; })()}</td>
                        <td className="stagecell"><SideChip l={l} /><span className="stage-name">{STAGES[l.stage].name}</span><StageBar l={l} /></td>
                        <td><AgeBadge l={l} ctx={ctx} /></td>
                        <td><TurnChip l={l} /></td>
                        <td><span className="disc" style={{ "--dc": DISC_COLOR[l.disclosure] } as React.CSSProperties}>{l.disclosure}</span></td>
                        <td><DateCell iso={l.lockExpires} kind="lock" l={l} today={today} lockAlert={settings.lockAlertDays} /></td>
                        <td><DateCell iso={l.closing} kind="close" l={l} today={today} lockAlert={settings.lockAlertDays} /></td>
                        <td><IcdCell l={l} ctx={ctx} /></td>
                        <td><CondCell l={l} /></td>
                        <td className="num">{money(l.amount)}</td>
                        <td><span className="ch">{l.channel}<br />{l.loanOfficer}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <div className="board">
            {STAGES.map((s, i) => {
              const items = visible.filter((l) => l.stage === i && !closedOut(l));
              const note = i === S.FUNDED ? `Wholesale: complete · Non-del: ${STAGES[S.FUNDED].ndSla} days to purchase` : s.ndOnly ? "Non-delegated only" : s.sla ? `Target ${s.sla} days` : "";
              return (
                <section key={s.name} className="col" aria-label={s.name}>
                  <h3>{s.name}<span>{items.length}</span></h3>
                  {note && <div className="sla">{note}</div>}
                  {items.length ? items.map((l) => (
                    <button key={l.id} className="card" onClick={() => setOpenId(l.id)}>
                      {l.side && <span className="row"><SideChip l={l} /></span>}
                      <span className="row"><b>{l.borrower}</b><AgeBadge l={l} ctx={ctx} /></span>
                      <span className="row"><span className="ch num">{money(l.amount)} · {isND(l) ? "Non-del" : "WS"}</span><TurnChip l={l} /></span>
                      {icdNeedsAction(l, ctx) && (() => { const m = icd(l, ctx)!; return <span className="row"><span className={`ipill ip-${m.sev}`}>ICD: {m.pill}</span></span>; })()}
                    </button>
                  )) : <div className="none-msg">No loans</div>}
                </section>
              );
            })}
            <section className="col" aria-label="Closed out">
              <h3>Withdrawn, denied, cancelled<span>{visible.filter(closedOut).length}</span></h3>
              {visible.filter(closedOut).map((l) => (
                <button key={l.id} className="card" onClick={() => setOpenId(l.id)}>
                  <span className="row"><SideChip l={l} /></span><b>{l.borrower}</b>
                  <span className="ch">At {STAGES[l.stage].name} · {fmt(toDate(l.side!.date))}</span>
                </button>
              ))}
            </section>
          </div>
        )}
      </main>

      {newLoan && <NewLoan loans={loans} sample={baseLoans.find((l) => l.stage >= 3) ?? baseLoans[0]} register={register} close={() => setNewLoan(false)} />}
      {open && <LoanDrawer key={open.id} loan={open} ctx={ctx} viewer={viewer} onClose={() => setOpenId(null)} act={(a) => act(open.id, a)} />}
      {toast && <div className={`toast${toast.bad ? " bad" : ""}`} role="status">{toast.text}</div>}
    </>
  );
}

/* ---------- small cells ---------- */
function Sel({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className={`sel${value !== "any" ? " on" : ""}`}>
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
}

export function SideChip({ l }: { l: Loan }) {
  if (!l.side) return null;
  return <span className={`side ${closedOut(l) ? "side-closed" : "side-noi"}`}>{l.side.type}</span>;
}

export function TurnChip({ l }: { l: Loan }) {
  const t = turn(l);
  return <span className={`turn t-${t.key}`} title={t.detail}>{t.label}</span>;
}

export function StageBar({ l }: { l: Loan }) {
  return (
    <div className="prog" aria-label={`Stage ${l.stage + 1} of ${stagesFor(l).length}: ${STAGES[l.stage].name}`}>
      {stagesFor(l).map((s, i) => (
        <i key={i} title={s.name} className={i < l.stage ? "d" : i === l.stage ? (l.side ? "c stop" : "c") : ""} />
      ))}
    </div>
  );
}

function AgeBadge({ l, ctx }: { l: Loan; ctx: Ctx }) {
  if (closedOut(l)) return <span className="badge none">Closed</span>;
  const d = daysInStage(l, ctx);
  if (d == null) return <span className="badge none">Done</span>;
  const a = ageOf(d, slaOf(l, l.stage), ctx);
  return <span className={`badge ${a}`} title={`Target ${slaOf(l, l.stage)} days`}>{d}d</span>;
}

function DateCell({ iso, kind, l, today, lockAlert }: { iso?: string; kind: "lock" | "close"; l: Loan; today: Date; lockAlert: number }) {
  if (!iso) return <span className="ch">{kind === "lock" && l.stage >= 2 && l.stage < S.FUNDED && !closedOut(l) ? "Floating" : "—"}</span>;
  const dt = toDate(iso);
  if (closedOut(l)) return <span className="date"><span className="num">{fmt(dt)}</span><small>n/a, closed out</small></span>;
  const n = diff(dt, today);
  let cls = "", note = rel(n);
  if (kind === "lock" && l.stage < S.FUNDED) {
    if (n < 0) { cls = "risk"; note = "expired"; }
    else if (n <= lockAlert) cls = "soon";
    else if (l.closing && iso < l.closing) { cls = "risk"; note = "before closing"; }
  }
  if (kind === "close" && l.stage < S.FUNDED && n <= 3 && l.stage < S.CTC) { cls = "risk"; note = `${rel(n)}, no CTC`; }
  if (kind === "close" && l.stage >= S.FUNDED) note = "closed";
  return <span className={`date ${cls}`}><span className="num">{fmt(dt)}</span><small>{note}</small></span>;
}

function CondCell({ l }: { l: Loan }) {
  if (!l.conditions.length) return <span className="ch">—</span>;
  const open = openConds(l).length, rej = rejectedConds(l).length;
  if (!open) return <span className="conds"><span className="clr">All cleared</span></span>;
  return <span className="conds"><b>{open}</b> open{rej ? <> · <span className="rej">{rej} rejected</span></> : null}</span>;
}

function IcdCell({ l, ctx }: { l: Loan; ctx: Ctx }) {
  const m = icd(l, ctx);
  if (!m) return <span className="ch">—</span>;
  const key = m.selfSend ? m.sendBy : m.orderBy!;
  const verb = m.selfSend ? "Send by" : "Order by";
  let when = "", sub = "";
  switch (m.state) {
    case "sent": when = `Sent ${fmt(toDate(l.cdSent!))}`; sub = m.sev === "late" ? "Waiting period ends after closing" : "Waiting period running"; break;
    case "ordered": when = `Ordered ${fmt(toDate(l.icdOrdered!.day))}`; sub = m.sev === "late" ? `Out ${fmt(m.out)}, after send-by` : `Expected out ${fmt(m.out)}`; break;
    case "missed": when = `${verb} ${fmt(key)}: missed`; sub = `Earliest closing now ${fmt(m.earliestClosing)}`; break;
    case "today": when = `${verb} today`; sub = m.selfSend ? "Send before end of day" : `${Math.floor((ctx.settings.icdCutoffMins - ctx.now.mins) / 60)}h ${(ctx.settings.icdCutoffMins - ctx.now.mins) % 60}m to cutoff`; break;
    default: when = `${verb} ${fmt(key)}`; sub = `${plural(countBiz(ctx.now.day, key, deskBiz), "business day")} left`;
  }
  const showReady = !m.selfSend && !["ordered", "sent"].includes(m.state);
  const items = showReady ? icdChecklist(l, ctx) : [];
  const ready = items.filter((x) => x.ok).length;
  return (
    <span className={`icell sev-${m.sev}`} title={m.head}>
      <span className={`ipill ip-${m.sev}`}>{m.pill}</span>
      <span className="when num">{when}</span>
      <span className="s">{sub}</span>
      {showReady && <span className={`rdy ${ready === items.length ? "ok" : "no"}`}>Sign-off: {ready} of {items.length} cleared</span>}
    </span>
  );
}

