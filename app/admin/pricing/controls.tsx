"use client";

import type { Grid } from "@/lib/pricing/tree";

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** A number box that saves when you leave it. Blank saves null when `allowBlank`. */
export function Num({ value, onSave, step = 0.125, allowBlank, w = 90, label }: { value: number | null; onSave: (v: number | null) => void; step?: number; allowBlank?: boolean; w?: number; label: string }) {
  return (
    <input className="cellin r num" style={{ width: w, minWidth: 0 }} type="number" step={step} key={String(value)} defaultValue={value == null ? "" : step < 0.01 ? value.toFixed(3) : value} aria-label={label}
      onBlur={(e) => { const t = e.target.value.trim(); if (t === "" && allowBlank) { if (value !== null) onSave(null); return; } const v = Number(t); if (isFinite(v) && t !== "" && v !== value) onSave(v); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
  );
}

export function GridEditor({ title, g, onCell }: { title: string; g: Grid; onCell: (ri: number, ci: number, v: number | null) => void }) {
  return (
    <div className="panel"><h3>{title}</h3>
      <div className="tw"><table className="dtable grid"><thead><tr><th>Score</th>{g.cols.map((x) => <th key={x} className="r">LTV ≤{x}%</th>)}</tr></thead><tbody>
        {g.grid.map((row, ri) => <tr key={ri}><td>{ri === 0 ? `≥${g.rows[0]}` : `${g.rows[ri]}–${g.rows[ri - 1] - 1}`}</td>
          {row.map((v, ci) => <td key={ci} className="r"><Num label={`Score row ${ri + 1}, LTV ${g.cols[ci]}`} w={74} allowBlank value={v} onSave={(x) => onCell(ri, ci, x == null ? null : r3(x))} /></td>)}</tr>)}
      </tbody></table></div>
      <p className="savenote">Blank = not offered at that score and LTV.</p></div>
  );
}
