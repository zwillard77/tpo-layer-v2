/**
 * Reads figures off REDACTED income documents and returns them in the shape the calculator's merge step expects
 * (the same JSON your Income Calculator artifact asked Claude for).
 *
 * Today this is the sample reader: it understands the layout of the sandbox's synthetic pay stubs, W-2s and VOEs
 * and nothing else. A document it doesn't recognise is reported as unread, never guessed at.
 * An AI reader (Anthropic API, server-side) can replace it later behind the same `IncomeReader` interface.
 */
export interface ReadDoc { name: string; data: Record<string, unknown> | null; why?: string }
export interface RedactedPage { file: string; n: number; redacted: string }
export interface IncomeReader { id: string; label: string; read(pages: RedactedPage[]): Promise<ReadDoc[]> }

const amt = (s?: string | null) => (s == null ? null : Number(s.replace(/[$,\s]/g, "")) || 0);
const grab = (t: string, re: RegExp) => { const m = re.exec(t); return m ? m[1].trim() : null; };
const date = (t: string, label: string) => grab(t, new RegExp(`${label}:\\s*(\\d{4}-\\d{2}-\\d{2})`, "i"));
const employerOf = (t: string) => grab(t, /^Employer(?:'s name)?:\s*(.+)$/im) ?? grab(t, /^c Employer's name:\s*(.+)$/im);

function readPaystub(t: string) {
  const thru = grab(t, /Pay period:\s*\d{4}-\d{2}-\d{2}\s+to\s+(\d{4}-\d{2}-\d{2})/i), start = grab(t, /Pay period:\s*(\d{4}-\d{2}-\d{2})/i);
  const type = /Rate type:\s*Salary/i.test(t) ? "salary" : /Rate type:\s*Hourly/i.test(t) ? "hourly" : null;
  const freq = (grab(t, /Pay frequency:\s*(\w+)/i) || "").toLowerCase().replace("-", "") || null;
  return {
    doc_type: "paystub", employer: employerOf(t), borrower: null, hire_date: date(t, "Hire date"), pay_frequency: freq,
    period_start: start, pay_date: date(t, "Pay date"), ytd_through: thru, ytd_year: thru ? +thru.slice(0, 4) : null, year_end: thru ? thru.slice(5, 7) === "12" && +thru.slice(8) >= 24 : false,
    rate: amt(grab(t, /Regular rate:\s*([\d,.]+)/i)), rate_type: type, period_hours: amt(grab(t, /Regular hours this period:\s*([\d,.]+)/i)),
    period_amount: amt(grab(t, /Regular pay this period:\s*([\d,.]+)/i)),
    ytd: { base: amt(grab(t, /YTD regular:\s*([\d,.]+)/i)), overtime: amt(grab(t, /YTD overtime:\s*([\d,.]+)/i)), bonus: amt(grab(t, /YTD bonus:\s*([\d,.]+)/i)), commission: amt(grab(t, /YTD commission:\s*([\d,.]+)/i)), other: 0 },
  };
}
function readW2(t: string) {
  const year = grab(t, /Wage and Tax Statement\s+(\d{4})/i);
  return { doc_type: "w2", employer: employerOf(t), borrower: null, w2: { year: year ? +year : null, box1: amt(grab(t, /^1 Wages, tips, other compensation:\s*([\d,.]+)/im)), box5: amt(grab(t, /^5 Medicare wages and tips:\s*([\d,.]+)/im)) } };
}
function readVoe(t: string) {
  const rows: Record<string, unknown>[] = [];
  for (const m of t.matchAll(/^(\d{4})( YTD)?:\s*([\d,.]+)\s*\|\s*([\d,.]+)\s*\|\s*([\d,.]+)\s*\|\s*([\d,.]+)/gim))
    rows.push({ year: +m[1], ytd: !!m[2], base: amt(m[3]), overtime: amt(m[4]), bonus: amt(m[5]), commission: amt(m[6]), other: 0 });
  const pay = grab(t, /Present base pay:\s*([\d,.]+)\s*(\w+)/i), hourly = /Present base pay:.*Hourly/i.test(t);
  return {
    doc_type: "voe", employer: employerOf(t), borrower: null, hire_date: date(t, "Date of hire"), ytd_through: date(t, "Earnings year to date through"),
    rate: amt(pay), rate_type: hourly ? "hourly" : "salary", pay_frequency: (grab(t, /Pay frequency:\s*(\w+)/i) || "").toLowerCase() || null,
    avg_hours: amt(grab(t, /Average hours per week:\s*([\d.]+)/i)), voe_years: rows,
  };
}

export const sampleReader: IncomeReader = {
  id: "sample",
  label: "Sample reader (sandbox documents only)",
  async read(pages) {
    const byFile = new Map<string, RedactedPage[]>();
    for (const p of pages) byFile.set(p.file, [...(byFile.get(p.file) ?? []), p]);
    const out: ReadDoc[] = [];
    for (const [file, ps] of byFile) {
      const t = ps.map((p) => p.redacted).join("\n");
      if (/EARNINGS STATEMENT/i.test(t) && /YTD regular/i.test(t)) out.push({ name: file, data: readPaystub(t) });
      else if (/Wage and Tax Statement/i.test(t)) out.push({ name: file, data: readW2(t) });
      else if (/VERIFICATION OF EMPLOYMENT/i.test(t) && /Earnings by year/i.test(t)) out.push({ name: file, data: readVoe(t) });
      else out.push({ name: file, data: null, why: t.trim() ? "Not a layout the sample reader knows. Enter these figures by hand, or use the AI reader once it's set up." : "No readable text on this document." });
    }
    return out;
  },
};
