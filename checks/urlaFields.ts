/**
 * Helpers for the URLA completeness check.
 *
 * checks/urla-fields.csv is the reviewable list: one row per item printed on the official
 * Fannie Mae Form 1003 / Freddie Mac Form 65 (Effective 1/2021), with the 1003-screen field that covers it.
 * The 1003 screens are drawn from URLA_SCHEMA (lib/domain/urlaSchema.ts), so if an item has a
 * field in the schema, it is on screen.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { URLA_SCHEMA, type FieldDef, type ListDef } from "../lib/domain/urlaSchema";

export const CSV_PATH = join(__dirname, "urla-fields.csv");
export const CSV_HEADER = ["form_section", "form_item", "screen_section", "screen_label", "field_key"] as const;
export type UrlaRow = Record<(typeof CSV_HEADER)[number], string>;

/** One entry per labelled thing on the 1003 screens: section headings, "Does not apply" boxes and fields. */
export interface ScreenField { section: string; label: string; key: string; heading: boolean }

export function screenFields(): ScreenField[] {
  const out: ScreenField[] = [];
  const keyOf = (...p: (string | undefined)[]) => p.filter(Boolean).join(".").replace("{b}", "n");
  for (const s of URLA_SCHEMA) {
    for (const g of s.groups) {
      out.push({ section: s.label, label: g.title, key: keyOf(g.base) || "(section heading)", heading: true });
      if (g.dna) out.push({ section: s.label, label: g.dna.label, key: keyOf(g.base, g.dna.k), heading: false });
      g.fields?.forEach((f: FieldDef) => out.push({ section: s.label, label: f.label, key: keyOf(g.base, f.k), heading: false }));
      const fromList = (ld: ListDef, base: string) => {
        const lb = keyOf(base, ld.k) + "[n]";
        ld.cols.forEach((f) => out.push({ section: s.label, label: f.label, key: keyOf(lb, f.k), heading: false }));
        if (ld.sub) { out.push({ section: s.label, label: ld.sub.title, key: keyOf(lb, ld.sub.list.k), heading: true }); fromList(ld.sub.list, lb); }
      };
      if (g.list) fromList(g.list, keyOf(g.base));
    }
  }
  return out;
}

/** Which 1003 screen section holds a given section of the official form ("1d. Previous Employment" -> "1b–1e..."). */
export function screenSectionFor(formSection: string): string {
  const code = formSection.split(/[ .]/)[0].toLowerCase();
  const prefix = code === "unmarried" ? "1a" : /^1[b-e]/.test(code) ? "1b" : code === "continuation" ? "continuation" : code;
  return prefix;
}
const inSection = (f: ScreenField, prefix: string) => f.section.toLowerCase().replace("–", "-").startsWith(prefix);

/**
 * The screen field that covers an item on the official form: searched in the matching screen section first,
 * preferring an exact label, then a label that starts with the item, then one that contains it; fields beat headings.
 */
export function findScreenField(formItem: string, formSection: string, fields = screenFields()): ScreenField | undefined {
  const want = formItem.toLowerCase();
  const score = (f: ScreenField) => {
    const l = f.label.toLowerCase();
    const m = l === want ? 3 : l.startsWith(want) ? 2 : l.includes(want) ? 1 : 0;
    return m === 0 ? 0 : m * 2 + (f.heading ? 0 : 1);
  };
  const best = (pool: ScreenField[]) => pool.map((f) => [score(f), f] as const).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0])[0]?.[1];
  const prefix = screenSectionFor(formSection);
  return best(fields.filter((f) => inSection(f, prefix))) ?? best(fields);
}

/** True when the screen label really contains the official form's wording. */
export const labelCovers = (screenLabel: string, formItem: string) => screenLabel.toLowerCase().includes(formItem.toLowerCase());

/* ---------- tiny CSV reader/writer (quotes, commas inside quotes) ---------- */
function parseLine(line: string): string[] {
  const cells: string[] = []; let cur = ""; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { cells.push(cur); cur = ""; } else cur += ch;
  }
  cells.push(cur);
  return cells;
}
const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function readUrlaCsv(path = CSV_PATH): UrlaRow[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l.trim());
  const head = parseLine(lines[0]);
  if (head.join(",") !== CSV_HEADER.join(",")) throw new Error(`urla-fields.csv header must be: ${CSV_HEADER.join(",")}`);
  return lines.slice(1).map((l) => { const c = parseLine(l); return Object.fromEntries(CSV_HEADER.map((h, i) => [h, (c[i] ?? "").trim()])) as UrlaRow; });
}

export function writeUrlaCsv(rows: UrlaRow[], path = CSV_PATH) {
  writeFileSync(path, [CSV_HEADER.join(","), ...rows.map((r) => CSV_HEADER.map((h) => cell(r[h])).join(","))].join("\n") + "\n");
}
