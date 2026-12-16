/**
 * Patterns for spotting real-looking personal data. Used by no-real-pii.test.ts.
 *
 * A "real-looking" SSN is 9 digits (with or without dashes) whose parts are in ranges the SSA actually issues:
 * area 001-899 except 666, group not 00, serial not 0000. Numbers outside those ranges (900-999, 000, 666)
 * can never be a real SSN, so test data may use them. 123-45-6789 is allowed as a well-known example
 * that appears as a placeholder on screen.
 */
export const KNOWN_EXAMPLE_SSNS = new Set(["123456789"]);

export function realLookingSsns(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(/(?<![\d.])(\d{3})[- ]?(\d{2})[- ]?(\d{4})(?![\d.])/g)) {
    const [whole, area, group, serial] = m;
    const a = Number(area);
    const plausible = a >= 1 && a <= 899 && a !== 666 && group !== "00" && serial !== "0000";
    if (plausible && !KNOWN_EXAMPLE_SSNS.has(area + group + serial)) hits.push(whole);
  }
  return hits;
}

/**
 * Full-length account numbers: a bare run of 8 to 17 digits (bank, card and loan account lengths).
 * Numbers glued to a letter prefix (credit report "CR50492406", DocMagic package "DM40544932") are
 * synthetic reference numbers, not account numbers, so they don't count.
 */
export function longDigitRuns(text: string): string[] {
  return [...text.matchAll(/(?<![\d.A-Za-z])\d{8,17}(?![\d.])/g)].map((m) => m[0]);
}

/** Fields that hold synthetic reference numbers, never borrower data. Each needs a reason. */
export const REFERENCE_NUMBER_FIELDS: { path: RegExp; why: string }[] = [
  { path: /\.aus\.\d+\.caseId$/, why: "automated underwriting case file ID (synthetic, made up by the mock AUS)" },
  { path: /\.lock\.sheetId$/, why: "rate sheet ID, built from the sheet's date" },
];
export const isReferenceField = (path: string) => REFERENCE_NUMBER_FIELDS.some((f) => f.path.test(path));

/** Every string value inside an object, with its path, e.g. ["urla.borrowers.0.ssnLast4", "4417"]. */
export function stringsIn(v: unknown, path = ""): [string, string][] {
  if (typeof v === "string") return [[path, v]];
  if (Array.isArray(v)) return v.flatMap((x, i) => stringsIn(x, `${path}.${i}`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => stringsIn(x, path ? `${path}.${k}` : k));
  return [];
}
