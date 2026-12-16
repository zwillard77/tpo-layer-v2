"use client";

import { useState } from "react";
import type { PricingConfig } from "@/lib/pricing/config";
import { setPrice } from "@/lib/pricing/config";
import { OCCUPANCIES, PROP_TYPES, PURPOSES } from "@/lib/pricing/products";
import { TXNS } from "@/lib/pricing/basis";
import { STATES } from "@/lib/domain/urla";
import {
  LIST_FIELDS, NODES, NUM_FIELDS, ROOT, SETTING_LABEL, addCustom, childrenOf, customAt, mapAt, newCustomId, nodeById, overrideCustom, overriddenBelow,
  pathTo, productsUnder, scalarAt, setHereCount, setMapKey, setScalar, updateCustom, whenText,
  type Channel, type Cond, type CustomAdj, type CustomResolved, type GridSet, type ListField, type MapKey, type NodeSettings, type NumField, type Op, type ScalarKey, type Tree,
} from "@/lib/pricing/tree";
import { GridEditor, Num } from "./controls";

type Update = (fn: (c: PricingConfig) => PricingConfig) => void;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const CH: Channel[] = ["Wholesale", "Non-Delegated"];
const nm = (id?: string) => (id ? nodeById(id)?.name ?? id : "");
const LIST_OPTS: Record<ListField, readonly string[]> = { occupancy: OCCUPANCIES, propType: PROP_TYPES, purpose: PURPOSES, state: STATES, txn: TXNS, channel: CH };

/** Lender pricing settings as a product tree: set things high up, change them lower down where needed. */
export default function ProductTree({ c, update, setMsg }: { c: PricingConfig; update: Update; setMsg: (m: string) => void }) {
  const [sel, setSel] = useState(ROOT);
  const edit = (fn: (t: Tree) => Tree, note: string) => { update((x) => ({ ...x, tree: fn(x.tree) })); setMsg(note); };
  return (
    <div className="ptree">
      <nav className="ptnav" aria-label="Product tree">
        <p className="muted small" style={{ margin: "0 0 8px" }}>Settings flow down. A level shows <span className="ptdot">n</span> when it sets its own.</p>
        <TreeList id={ROOT} tree={c.tree} sel={sel} setSel={setSel} depth={0} />
      </nav>
      <NodeEditor key={sel} id={sel} c={c} edit={edit} update={update} setMsg={setMsg} go={setSel} />
    </div>
  );
}

function TreeList({ id, tree, sel, setSel, depth }: { id: string; tree: Tree; sel: string; setSel: (id: string) => void; depth: number }) {
  const n = nodeById(id)!, kids = childrenOf(id), count = setHereCount(tree, id);
  return (
    <>
      <button className={`ptitem lv-${n.level}`} style={{ paddingLeft: 8 + depth * 16 }} aria-current={sel === id ? "true" : undefined} onClick={() => setSel(id)}>
        <span>{n.name}</span>{count > 0 && <span className="ptdot" title={`${count} setting${count > 1 ? "s" : ""} set here`}>{count}</span>}
      </button>
      {kids.map((k) => <TreeList key={k.id} id={k.id} tree={tree} sel={sel} setSel={setSel} depth={depth + 1} />)}
    </>
  );
}

type Edit = (fn: (t: Tree) => Tree, note: string) => void;
function NodeEditor({ id, c, edit, update, setMsg, go }: { id: string; c: PricingConfig; edit: Edit; update: Update; setMsg: (m: string) => void; go: (id: string) => void }) {
  const n = nodeById(id)!, t = c.tree, prods = productsUnder(id), path = pathTo(id);
  const hasGov = prods.some((p) => p.llpa === "GOV"), hasFha = prods.some((p) => p.type === "FHA");
  const gridKind = prods.every((p) => p.llpa === "JUMBO") ? "Jumbo" : prods.every((p) => p.llpa === "NQM") ? "Non-QM" : null;
  const hasEscrow = prods.some((p) => p.type === "Conventional" || p.type === "Jumbo" || p.type === "Non-QM");
  const where = `on ${n.name}`;

  /* a single value: shows where it comes from, saves here, can be reset to inherit */
  const scalar = (k: ScalarKey, label: string, o: { step?: number; pct?: boolean; dollars?: boolean; blank?: string } = {}) => {
    const s = scalarAt(t, id, k), here = s.from === id, below = overriddenBelow(t, id, k);
    const raw = s.v as number | undefined, shown = raw == null ? null : o.pct ? +(raw * 100).toFixed(2) : raw;
    return (
      <tr key={k}><td>{label}</td>
        <td className="r"><Num label={`${label} ${where}`} step={o.step ?? 0.125} w={o.dollars ? 110 : 90} allowBlank={!!o.blank} value={shown}
          onSave={(v) => edit((x) => setScalar(x, id, k, v == null ? undefined : (o.pct ? v / 100 : o.dollars || o.step === 1 ? Math.round(v) : r3(v)) as never), `${label} ${v == null ? "cleared" : "set"} ${where}.`)} /></td>
        <td><Src here={here} from={s.from} blank={raw == null ? o.blank : undefined} onReset={() => edit((x) => setScalar(x, id, k, undefined), `${label} ${where} now comes from ${nm(scalarAt(setScalar(t, id, k, undefined), id, k).from) || "the default"}.`)} go={go} />
          <Below nodes={below} go={go} /></td></tr>
    );
  };
  const mapRow = (k: MapKey, key: string, label: string, o: { step?: number; bool?: boolean } = {}) => {
    const s = mapAt(t, id, k)[key], here = s?.from === id, below = overriddenBelow(t, id, k, key);
    return (
      <tr key={`${k}-${key}`}><td>{label}</td>
        <td className="r">{o.bool
          ? <label className="sw"><input type="checkbox" checked={s?.v !== false} aria-label={`${label} ${where}`} onChange={(e) => edit((x) => setMapKey(x, id, k, key, e.target.checked), `${label} ${e.target.checked ? "turned on" : "turned off"} ${where}.`)} /><span /></label>
          : <Num label={`${label} ${where}`} step={o.step ?? 0.125} value={(s?.v as number | undefined) ?? 0} onSave={(v) => edit((x) => setMapKey(x, id, k, key, r3(v ?? 0)), `${label} set ${where}.`)} />}</td>
        <td><Src here={here} from={s?.from} blank={s ? undefined : o.bool ? "On (default)" : "None"} onReset={() => edit((x) => setMapKey(x, id, k, key, undefined), `${label} ${where} now inherited.`)} go={go} />
          <Below nodes={below} go={go} /></td></tr>
    );
  };

  return (
    <div className="ptmain">
      <div className="panel pthead">
        <div className="ptcrumb">{path.map((p, i) => <span key={p.id}>{i > 0 && " › "}{p.id === id ? <b>{p.name}</b> : <button className="lnk" onClick={() => go(p.id)}>{p.name}</button>}</span>)}</div>
        <p className="savenote" style={{ margin: "6px 0 0" }}>
          {n.level === "product" ? "Settings for this product. Anything not set here comes from the levels above." : `Settings here apply to ${prods.length} product${prods.length > 1 ? "s" : ""} below: ${prods.map((p) => p.name).join(", ")}. A lower level can change any of them.`}</p>
      </div>

      <div className="panel"><h3>Price adjusters</h3>
        <table className="dtable pttable"><thead><tr><th>Setting</th><th className="r">Points</th><th>Comes from</th></tr></thead><tbody>
          {scalar("priceAdj", SETTING_LABEL.priceAdj, { blank: "None" })}
          {CH.map((ch) => mapRow("channelAdj", ch, `${ch === "Wholesale" ? "Wholesale" : "Non-delegated"} channel`))}
          {c.lock.days.map((d) => mapRow("lockAdj", String(d), `${d}-day lock`))}
          {hasEscrow && scalar("escrow", "Escrow waiver")}
          {scalar("reno", "Renovation loan")}
          {scalar("construction", "Construction-to-permanent")}
          {hasFha && scalar("fhaHB", "FHA high-balance")}
        </tbody></table>
        <TierTable title="Loan amount" k="amt" id={id} t={t} edit={edit} go={go} rows={(v) => (v as { to: number; v: number }[]).map((a, i, all) => [`${i ? usd(all[i - 1].to + 1) : "$0"} ${a.to >= 1e11 ? "and up" : `to ${usd(a.to)}`}`, a.v])}
          set={(v, i, x) => (v as { to: number; v: number }[]).map((a, j) => (j === i ? { ...a, v: x } : a))} />
        {hasGov && <TierTable title="FHA, VA and USDA credit score" k="ficoTiers" id={id} t={t} edit={edit} go={go} rows={(v) => (v as [number, number][]).map(([f, x], i, all) => [i === 0 ? `${f} and up` : `${f} to ${all[i - 1][0] - 1}`, x])}
          set={(v, i, x) => (v as [number, number][]).map(([f, y], j) => [f, j === i ? x : y] as [number, number])} />}
        <StateTable id={id} t={t} edit={edit} mapRow={mapRow} />
      </div>

      <div className="panel"><h3>Eligibility rules</h3>
        <table className="dtable pttable"><thead><tr><th>Rule</th><th className="r">Value</th><th>Comes from</th></tr></thead><tbody>
          {CH.map((ch) => mapRow("offered", ch, `Offered to ${ch === "Wholesale" ? "wholesale" : "non-delegated"}`, { bool: true }))}
          {scalar("minFico", "Minimum credit score", { step: 1, blank: "Agency minimum" })}
          {scalar("maxDti", "Maximum DTI %", { step: 0.5, pct: true, blank: "Product default" })}
          {scalar("maxLtv", "Maximum LTV %", { step: 0.5, blank: "Agency maximum" })}
        </tbody></table>
        <p className="savenote">Blank = the agency or product default. A lender overlay can only be stricter than the agency for LTV; minimum score and DTI replace the default.</p>
      </div>

      <div className="panel"><h3>Price caps and compensation</h3>
        <table className="dtable pttable"><thead><tr><th>Setting</th><th className="r">Value</th><th>Comes from</th></tr></thead><tbody>
          {CH.map((ch) => mapRow("cap", ch, `Maximum price, ${ch === "Wholesale" ? "wholesale" : "non-delegated"}`))}
          {scalar("lpcPct", "Lender-paid comp (% of loan)")}
          {scalar("lpcMax", "Lender-paid comp maximum ($)", { step: 500, dollars: true })}
        </tbody></table>
        <p className="savenote">Non-delegated prices are servicing-released; there&apos;s no broker comp on that channel.</p>
      </div>

      {gridKind && <GridPanel id={id} t={t} edit={edit} go={go} kind={gridKind} />}
      {n.product && <BasePrices c={c} pid={n.product.id} update={update} setMsg={setMsg} />}
      <CustomPanel id={id} t={t} edit={edit} go={go} />
    </div>
  );
}

function Src({ here, from, blank, onReset, go }: { here: boolean; from?: string; blank?: string; onReset: () => void; go: (id: string) => void }) {
  if (here) return <span className="ptsrc here">Set here <button className="lnk" onClick={onReset}>Reset to inherited</button></span>;
  if (!from) return <span className="ptsrc muted">{blank ?? "Not set"}</span>;
  return <span className="ptsrc">From <button className="lnk" onClick={() => go(from)}>{nm(from)}</button></span>;
}
function Below({ nodes, go }: { nodes: { id: string; name: string }[]; go: (id: string) => void }) {
  if (!nodes.length) return null;
  return <span className="ptbelow">Changed below on {nodes.slice(0, 3).map((x, i) => <span key={x.id}>{i > 0 && ", "}<button className="lnk" onClick={() => go(x.id)}>{x.name}</button></span>)}{nodes.length > 3 ? ` and ${nodes.length - 3} more` : ""}: a change here won&apos;t reach {nodes.length > 1 ? "them" : "it"}.</span>;
}

function TierTable({ title, k, id, t, edit, go, rows, set }: {
  title: string; k: "amt" | "ficoTiers"; id: string; t: Tree; edit: Edit; go: (id: string) => void;
  rows: (v: NonNullable<NodeSettings["amt" | "ficoTiers"]>) => [string, number][]; set: (v: NonNullable<NodeSettings["amt" | "ficoTiers"]>, i: number, x: number) => NonNullable<NodeSettings["amt" | "ficoTiers"]>;
}) {
  const s = scalarAt(t, id, k), where = `on ${nm(id)}`;
  if (!s.v) return null;
  return (
    <div className="pttier">
      <div className="pttierh"><b>{title}</b> <Src here={s.from === id} from={s.from} onReset={() => edit((x) => setScalar(x, id, k, undefined), `${title} adjusters ${where} now inherited.`)} go={go} />
        <Below nodes={overriddenBelow(t, id, k)} go={go} /></div>
      <table className="dtable pttable"><tbody>{rows(s.v).map(([label, v], i) => (
        <tr key={label}><td>{label}</td><td className="r"><Num label={`${title} ${label} ${where}`} value={v} onSave={(x) => edit((tt) => setScalar(tt, id, k, set(s.v!, i, r3(x ?? 0)) as never), `${title} adjuster set ${where}.`)} /></td><td /></tr>))}</tbody></table>
      {s.from !== id && <p className="savenote" style={{ margin: "4px 0 0" }}>Changing a row copies this table to {nm(id)}.</p>}
    </div>
  );
}

function StateTable({ id, t, edit, mapRow }: { id: string; t: Tree; edit: Edit; mapRow: (k: MapKey, key: string, label: string) => React.ReactNode }) {
  const [st, setSt] = useState(""), m = mapAt(t, id, "state"), keys = Object.keys(m).sort();
  return (
    <div className="pttier"><div className="pttierh"><b>Property state</b></div>
      <table className="dtable pttable"><tbody>{keys.map((k) => mapRow("state", k, k))}</tbody></table>
      <div className="kv" style={{ marginTop: 8 }}>
        <label>Add a state adjuster here<select value={st} onChange={(e) => setSt(e.target.value)}><option value="">Pick a state</option>{STATES.filter((x) => !(x in m)).map((x) => <option key={x}>{x}</option>)}</select></label>
        <button className="btn" disabled={!st} onClick={() => { edit((x) => setMapKey(x, id, "state", st, 0), `${st} added on ${nm(id)}. Enter its adjustment.`); setSt(""); }}>Add</button></div>
    </div>
  );
}

function GridPanel({ id, t, edit, go, kind }: { id: string; t: Tree; edit: Edit; go: (id: string) => void; kind: "Jumbo" | "Non-QM" }) {
  const s = scalarAt(t, id, "grid"), g = s.v, where = `on ${nm(id)}`;
  if (!g) return <div className="panel"><h3>{kind} investor grid</h3><p className="savenote">No grid is set above this level.</p></div>;
  const save = (fn: (x: GridSet) => void, note: string) => edit((tt) => { const n = structuredClone(g); fn(n); return setScalar(tt, id, "grid", n); }, note);
  const addons: [keyof GridSet, string][] = [["co", "Cash-out refinance"], ["second", "Second home"], ["invest", "Investment property"], ...(kind === "Jumbo" ? [["over15", "Loan amount over $1.5M"], ["over2", "Loan amount over $2M"]] as [keyof GridSet, string][] : [])];
  return (
    <>
      <div className="panel ptgridhead"><h3>{kind} investor grid</h3>
        <Src here={s.from === id} from={s.from} onReset={() => edit((x) => setScalar(x, id, "grid", undefined), `${kind} grid ${where} now inherited.`)} go={go} />
        <Below nodes={overriddenBelow(t, id, "grid")} go={go} />
        {s.from !== id && <p className="savenote" style={{ margin: "4px 0 0" }}>Changing a cell copies the grid to {nm(id)}.</p>}</div>
      <GridEditor title={`${kind}: credit score by LTV`} g={g} onCell={(ri, ci, v) => save((x) => { x.grid[ri][ci] = v; }, `${kind} grid cell saved ${where}.`)} />
      <div className="panel"><h3>{kind} add-ons</h3><div className="kv">
        {addons.map(([k, label]) => <label key={k}>{label}<Num label={`${label} ${where}`} value={(g[k] as number) ?? 0} onSave={(v) => save((x) => { (x[k] as number) = r3(v ?? 0); }, `${label} saved ${where}.`)} /></label>)}</div></div>
    </>
  );
}

function BasePrices({ c, pid, update, setMsg }: { c: PricingConfig; pid: string; update: Update; setMsg: (m: string) => void }) {
  return (
    <div className="panel"><h3>Rate sheet: base prices (30-day)</h3>
      <p className="savenote" style={{ marginTop: 0 }}>This product&apos;s rows on sheet {c.sheet.id}. Publish market moves and import or export the whole sheet on the Rate sheet tab.</p>
      <div className="tw" style={{ maxHeight: 360, overflowY: "auto" }}><table className="dtable"><thead><tr><th>Rate</th><th className="r">Base price</th><th className="r">With market move</th></tr></thead><tbody>
        {(c.prices[pid] ?? []).map(([rate, price]) => (
          <tr key={rate}><td className="num">{rate.toFixed(3)}%</td>
            <td className="r"><Num label={`Price at ${rate.toFixed(3)}%`} value={price} step={0.001} onSave={(v) => { if (v != null) { update((x) => setPrice(x, pid, rate, v)); setMsg(`Price at ${rate.toFixed(3)}% saved.`); } }} /></td>
            <td className="r num">{(price + (c.sheet.move || 0)).toFixed(3)}</td></tr>))}
      </tbody></table></div>
    </div>
  );
}

/* ---------- custom adjusters ---------- */
function CustomPanel({ id, t, edit, go }: { id: string; t: Tree; edit: Edit; go: (id: string) => void }) {
  const list = customAt(t, id), [adding, setAdding] = useState(false), where = `on ${nm(id)}`;
  const inherited = list.filter((a) => a.from !== id), own = list.filter((a) => a.from === id);
  const ovHere = (a: CustomResolved) => t[id]?.customOv?.[a.id];
  return (
    <div className="panel"><h3>Custom adjusters</h3>
      <p className="savenote" style={{ marginTop: 0 }}>Your own price adjustments with conditions. They add up down the tree; a lower level can change the amount or turn one off.</p>
      {list.length === 0 && <p className="muted small">None yet.</p>}
      {list.length > 0 && <table className="dtable ptcustom"><thead><tr><th>Adjuster</th><th>When</th><th className="r">Points</th><th>Comes from</th><th /></tr></thead><tbody>
        {inherited.map((a) => {
          const ov = ovHere(a);
          return (
            <tr key={a.id} className={a.off ? "muted" : ""}><td><b>{a.name}</b>{a.off && <span className="tagc">off</span>}</td><td className="small">{whenText(a)}</td>
              <td className="r"><Num label={`${a.name} ${where}`} value={a.v} onSave={(v) => edit((x) => overrideCustom(x, id, a.id, { ...ov, v: r3(v ?? 0) }), `${a.name} changed ${where}.`)} /></td>
              <td className="small">From <button className="lnk" onClick={() => go(a.from)}>{nm(a.from)}</button>{a.changedAt && <> · changed on {a.changedAt === id ? "this level" : <button className="lnk" onClick={() => go(a.changedAt!)}>{nm(a.changedAt)}</button>}</>}</td>
              <td className="r nowrap">
                <button className="btn sm" onClick={() => edit((x) => overrideCustom(x, id, a.id, { ...ov, off: !a.off }), `${a.name} turned ${a.off ? "on" : "off"} ${where}.`)}>{a.off ? "Turn on here" : "Turn off here"}</button>
                {ov && <button className="lnk" style={{ marginLeft: 8 }} onClick={() => edit((x) => overrideCustom(x, id, a.id, null), `${a.name} ${where} back to inherited.`)}>Reset</button>}</td></tr>
          );
        })}
        {own.map((a) => (
          <tr key={a.id}><td><b>{a.name}</b></td><td className="small">{whenText(a)}</td>
            <td className="r"><Num label={`${a.name} ${where}`} value={a.v} onSave={(v) => edit((x) => updateCustom(x, id, a.id, { v: r3(v ?? 0) }), `${a.name} saved.`)} /></td>
            <td className="small"><span className="ptsrc here">Added here</span><Below nodes={NODES.filter((nn) => t[nn.id]?.customOv?.[a.id])} go={go} /></td>
            <td className="r"><button className="btn sm danger" onClick={() => { if (confirm(`Remove "${a.name}" from ${nm(id)} and everything below it?`)) edit((x) => updateCustom(x, id, a.id, null), `${a.name} removed.`); }}>Remove</button></td></tr>))}
      </tbody></table>}
      {adding ? <CustomForm onCancel={() => setAdding(false)} onSave={(a) => { edit((x) => addCustom(x, id, { ...a, id: newCustomId(x) }), `${a.name} added ${where}.`); setAdding(false); }} />
        : <div className="actions" style={{ marginTop: 10 }}><button className="btn primary" onClick={() => setAdding(true)}>Add a custom adjuster here</button></div>}
    </div>
  );
}

function CustomForm({ onSave, onCancel }: { onSave: (a: Omit<CustomAdj, "id">) => void; onCancel: () => void }) {
  const [name, setName] = useState(""), [v, setV] = useState("-0.125"), [when, setWhen] = useState<Cond[]>([]);
  const [f, setF] = useState<NumField | ListField>("ltv");
  const isList = f in LIST_FIELDS;
  const [op, setOp] = useState<Op>(">"), [n, setN] = useState(""), [pick, setPick] = useState<string[]>([]);
  const addCond = () => {
    if (isList) { if (!pick.length) return; setWhen([...when, { f: f as ListField, in: pick }]); }
    else { const x = Number(n.replace(/[^0-9.]/g, "")); if (n === "" || !Number.isFinite(x)) return; setWhen([...when, { f: f as NumField, op, n: x }]); }
    setN(""); setPick([]);
  };
  const ok = name.trim().length > 1 && Number.isFinite(Number(v)) && v !== "";
  return (
    <div className="ptform">
      <div className="form two">
        <label className="fld"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Condo over 75% LTV" aria-label="Adjuster name" /></label>
        <label className="fld"><span>Points (negative = costs the borrower)</span><input type="number" step={0.125} value={v} onChange={(e) => setV(e.target.value)} aria-label="Adjuster points" /></label>
      </div>
      <div className="ptconds"><b>Applies when</b> {when.length ? whenText({ when }) : <span className="muted">every loan (add conditions to narrow it)</span>}
        {when.length > 0 && <button className="lnk" style={{ marginLeft: 8 }} onClick={() => setWhen(when.slice(0, -1))}>Remove last</button>}</div>
      <div className="ptcondrow">
        <select value={f} onChange={(e) => { setF(e.target.value as NumField | ListField); setPick([]); setN(""); }} aria-label="Condition field">
          {Object.entries(NUM_FIELDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          {Object.entries(LIST_FIELDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {isList ? (
          f === "state"
            ? <select multiple value={pick} onChange={(e) => setPick(Array.from(e.target.selectedOptions, (o) => o.value))} aria-label="States" size={4}>{STATES.map((x) => <option key={x}>{x}</option>)}</select>
            : <span className="ptpicks">{LIST_OPTS[f as ListField].map((o) => <label key={o}><input type="checkbox" checked={pick.includes(o)} onChange={(e) => setPick(e.target.checked ? [...pick, o] : pick.filter((x) => x !== o))} /> {o}</label>)}</span>
        ) : <>
          <select value={op} onChange={(e) => setOp(e.target.value as Op)} aria-label="Comparison">{[">", ">=", "<", "<="].map((o) => <option key={o} value={o}>{o === ">=" ? "≥" : o === "<=" ? "≤" : o}</option>)}</select>
          <input value={n} onChange={(e) => setN(e.target.value)} placeholder={f === "amount" ? "500000" : f === "fico" ? "700" : "75"} inputMode="decimal" aria-label="Condition value" style={{ width: 110 }} /></>}
        <button className="btn" onClick={addCond}>Add condition</button>
      </div>
      <div className="actions" style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={!ok} onClick={() => onSave({ name: name.trim(), v: r3(Number(v)), when })}>Save adjuster</button>
        <button className="btn" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}
