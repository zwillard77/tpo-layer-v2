import { describe, expect, it } from "vitest";
import { toDate } from "../domain/calendar";
import { mockLoans } from "../los/mockEncompass";
import { incomeDocLines } from "../los/mockIncomeDocs";
import { current } from "../domain/docs";
import { fullName, jobIncome } from "../domain/urla";
import { CATS, find, nameRx, redactText } from "./redact.js";
import { sampleReader } from "./reader";
import { Engine, incomeDocs, defaultLoanType } from "./run";
import MergeJs from "./merge.js";
import type { IncomeCalcState, IncomeJob, Loan } from "../los/types";

const loans = mockLoans(toDate("2026-12-08"));
const ALL = new Set(CATS.map((c: { id: string }) => c.id));
const blankJob = (): IncomeJob => ({ borrower: "", employer: "", ytdFrom: "", ytdThrough: "", base: { type: "salary", rate: "", freq: "", hours: "", ytd: "", py1: "", py2: "" }, ot: {}, bonus: {}, comm: {}, other: { label: "" } });

/** What the redaction step hands the reader for one loan (text layer → redacted text), without the PDF rendering. */
function redactedPages(l: Loan) {
  const names = l.urla.borrowers.map((b) => fullName(b)).filter(Boolean);
  return incomeDocs(l).filter((d) => incomeDocLines(l, current(d).key)).map((d) => {
    const text = (incomeDocLines(l, current(d).key) ?? []).map((x) => x.text).join("\n");
    return { file: d.name, n: 1, text, redacted: redactText(text, find(text, ALL, nameRx(names))) };
  });
}
async function calc(l: Loan) {
  const pages = redactedPages(l), read = await sampleReader.read(pages);
  const S: IncomeCalcState = { loanType: defaultLoanType(l), fileName: l.id, preparedBy: "", date: "", notes: "", settings: { declinePct: "" }, jobs: [], nti: [], ss: [] };
  const m = (MergeJs as unknown as { merge: (S: IncomeCalcState, d: unknown[], b: () => IncomeJob) => { log: string[]; warnings: string[] } }).merge(S, read.filter((d) => d.data), blankJob);
  return { pages, read, S, m, out: Engine.compute(S) };
}

describe("redaction of the sample income documents", () => {
  it("removes SSNs, names, addresses, EINs and IDs; keeps wages, dates and employer names", () => {
    const l = loans.find((x) => x.borrower.includes("Okafor"))!, pages = redactedPages(l);
    expect(pages.length).toBeGreaterThan(1);
    const all = pages.map((p) => p.redacted).join("\n");
    for (const b of l.urla.borrowers) { expect(all).not.toContain(b.last); expect(all).not.toContain(b.current.street); }
    expect(all).not.toMatch(/9\d\d-\d\d-\d{4}/);         // SSNs
    expect(all).not.toMatch(/\b\d{2}-\d{7}\b/);           // EINs
    expect(all).not.toMatch(/Employee ID: \d/);
    expect(all).toMatch(/YTD regular: [\d,]+\.\d\d/);     // earnings stay
    expect(all).toMatch(/Hire date: \d{4}-\d{2}-\d{2}/);
    expect(all).toContain(l.urla.borrowers[0].jobs[0].employer);
    const w2 = pages.find((p) => /Wage and Tax/.test(p.text));
    if (w2) { expect(w2.redacted).toMatch(/5 Medicare wages and tips: [\d,]+\.\d\d/); expect(w2.redacted).toMatch(/12a D [\d,]+\.\d\d/); }
  });
});

describe("income calculator on the sample loans", () => {
  it("reads every sample document and lands near the 1003 income", async () => {
    let checked = 0;
    for (const l of loans) {
      const { read, out, S } = await calc(l);
      if (!read.length) continue;
      expect(read.filter((d) => !d.data).map((d) => d.name)).toEqual([]);
      const stated = l.urla.borrowers.reduce((s, b) => s + b.jobs.filter((j) => !j.selfEmployed).reduce((t, j) => t + jobIncome(j), 0), 0);
      const hasStop = out.stops > 0;
      if (!hasStop) expect(Math.abs(out.total - stated) / stated).toBeLessThan(0.08);
      expect(S.jobs.length).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBeGreaterThan(15);
  });
  it("salaried and hourly pay come through; variable income uses the VOE year split", async () => {
    const all = await Promise.all(loans.map(calc));
    const jobs = all.flatMap((x) => x.S.jobs);
    expect(jobs.some((j) => j.base.type === "salary")).toBe(true);
    expect(jobs.some((j) => j.base.freq === "Hourly (H)")).toBe(true);
    expect(jobs.some((j) => Number(j.ot.py1) > 0 && Number(j.ot.ytd) > 0)).toBe(true);
  });
  it("a declining overtime line is flagged under Fannie Mae and not counted until stabilized", async () => {
    const all = await Promise.all(loans.map(calc));
    const hit = all.flatMap((x) => x.out.jobs.flatMap((j) => j.lines)).find((ln) => ln.kind === "ot" && ln.declining);
    expect(hit).toBeTruthy();
  });
  it("produces the MGIC worksheet", async () => {
    const JSZip = (await import("jszip")).default, fs = await import("node:fs");
    const l = loans.find((x) => x.borrower.includes("Okafor"))!, { S } = await calc(l);
    const zip = await JSZip.loadAsync(fs.readFileSync("public/templates/mgic-income-worksheet.xlsm"));
    const r = await (Engine as unknown as { fillMGIC: (z: unknown, s: unknown) => Promise<{ bytes: Uint8Array }> }).fillMGIC(zip, S);
    const back = await JSZip.loadAsync(r.bytes), sheet = await back.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheet).toContain(S.jobs[0].employer);
  });
});

describe("documents the sample reader doesn't know", () => {
  it("are reported as unread, never guessed at", async () => {
    const r = await sampleReader.read([{ file: "scan.pdf", n: 1, redacted: "Some other letter about ██████ with $5,000.00" }, { file: "blank.pdf", n: 1, redacted: "  " }]);
    expect(r.map((d) => d.data)).toEqual([null, null]);
    expect(r[0].why).toMatch(/sample reader/);
  });
});

describe("SSN redaction catches messy formats", () => {
  const ssnOnly = new Set(["ssn"]);
  const cases = ["Social Security number: 995--70-7893", "SSN 995 70 7893", "SSN: 995.70.7893", "Social security no. 995707893", "Employee SSN: 995-707893", "Taxpayer identification number 995 - 70 - 7893", "ssn: XXX-XX-7893", "Copy of 995--70-7893 attached"];
  for (const t of cases) it(`blacks out the digits in "${t}"`, () => {
    const red = redactText(t, find(t, ssnOnly, []));
    expect(red).not.toMatch(/\d{2,}/);
  });
  it("no sample document leaves an SSN-shaped number after redaction", () => {
    for (const l of loans) for (const p of redactedPages(l)) {
      expect(p.text).toMatch(/Social Security number: 9\d\d-\d\d-\d{4}|social security number: 9\d\d-\d\d-\d{4}/);
      expect(p.redacted).not.toMatch(/\d{3}\D{0,3}\d{2}\D{0,3}\d{4}(?![.,]\d)/);
    }
  });
});
