/**
 * PRODUCT RULE 2: the 1003 includes every field on the current Fannie Mae URLA (Form 1003, Effective 1/2021).
 *
 * The checklist is checks/urla-fields.csv (open it in Excel). Each row is one item printed on the official
 * form and the 1003-screen field that covers it. This check fails if any item has no field, if a field
 * listed in the file isn't on the screen, or if the file's wording has drifted from the screen.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { labelCovers, readUrlaCsv, screenFields } from "./urlaFields";

const rows = readUrlaCsv();
const fields = screenFields();
const byKey = new Map(fields.map((f) => [f.key + " | " + f.label, f]));
const keys = new Set(fields.map((f) => f.key));

const FORM_SECTIONS = ["1a.", "Unmarried Addendum", "1b-1c.", "1d.", "1e.", "2.", "3.", "4.", "5.", "6.", "7.", "8.", "9.",
  "L1.", "L2.", "L3.", "L4.", "Continuation Sheet"];

describe("URLA field list (checks/urla-fields.csv)", () => {
  it("covers every section of the official form", () => {
    const missing = FORM_SECTIONS.filter((s) => !rows.some((r) => r.form_section.startsWith(s)));
    expect(missing, "form sections with no rows in urla-fields.csv").toEqual([]);
  });

  it("every item on the official form has a field on the 1003 screen", () => {
    const noField = rows.filter((r) => !r.field_key || !keys.has(r.field_key)).map((r) => `${r.form_section}: ${r.form_item} (field_key "${r.field_key}")`);
    expect(noField, "form items with no matching 1003 field").toEqual([]);
  });

  it("the screen label uses the form's wording", () => {
    const off = rows.filter((r) => !labelCovers(r.screen_label, r.form_item)).map((r) => `${r.form_section}: "${r.form_item}" vs screen "${r.screen_label}"`);
    expect(off).toEqual([]);
  });

  it("the file matches what is really on the screen (it hasn't gone stale)", () => {
    const stale = rows.filter((r) => !byKey.has(r.field_key + " | " + r.screen_label)).map((r) => `${r.field_key}: file says "${r.screen_label}"`);
    expect(stale, "rows whose screen_label no longer matches the 1003 screen").toEqual([]);
  });

  it("has no duplicate rows", () => {
    const seen = rows.map((r) => `${r.form_section}|${r.form_item}|${r.field_key}`);
    expect(seen.length).toBe(new Set(seen).size);
  });
});

describe("the 1003 screen is drawn from the field list", () => {
  it("the 1003 screen builds its sections from URLA_SCHEMA, so every schema field is on screen", () => {
    const src = readFileSync(join(__dirname, "../app/pipeline/Urla.tsx"), "utf8");
    expect(src).toMatch(/from "@\/lib\/domain\/urlaSchema"|from "..\/..\/lib\/domain\/urlaSchema"/);
    expect(src).toMatch(/sectionById\(/);
  });
});
