/**
 * The income calculator pipeline (runs in the browser):
 *   1. take the loan's income documents,
 *   2. redact PII (lib/income/redact.js, from the Income Doc Redactor),
 *   3. read the figures off the REDACTED text only (lib/income/reader.ts),
 *   4. merge them into the calculator (lib/income/merge.js) and calculate (lib/income/engine.js).
 * Exports: the MGIC income worksheet (.xlsm) and a findings PDF.
 */
import type { IncomeCalcState, IncomeJob, IncomeLoanType, IncomeRecord, Loan, LoanDoc } from "../los/types";
import { loadVersion } from "../los/docStore";
import { current } from "../domain/docs";
import { fullName, mortgageType } from "../domain/urla";
import { sampleReader, type IncomeReader } from "./reader";
import EngineJs from "./engine.js"; // plain JS, ported from the artifact
import MergeJs from "./merge.js";
import { redactFiles as redactFilesJs } from "./redact.js";

/* ---------- the calculator engine, typed for the screens ---------- */
export interface Flag { lv: "stop" | "warn" | "info"; t: string }
export interface Period { key: string; label: string; amt: number; months: number }
export interface CalcLine { kind: string; label: string; monthly: number; method: string; cite: string; flags: Flag[]; empty?: boolean; periods?: Period[]; used: string[]; history?: number; declining?: boolean; change?: number | null }
export interface CalcOut { loan: IncomeLoanType; jobs: { job: IncomeJob; lines: CalcLine[]; total: number }[]; nti: { src: Record<string, string>; res: CalcLine }[]; ss: { src: Record<string, string>; res: CalcLine }[]; total: number; byBorrower: Record<string, number>; flags: number; stops: number }
interface EngineApi {
  LOANS: Record<IncomeLoanType, { name: string; short: string; guide: string }>;
  RULES: Record<IncomeLoanType, [string, string][]>;
  compute(state: IncomeCalcState, loan?: IncomeLoanType): CalcOut;
  fillMGIC(zip: unknown, state: IncomeCalcState): Promise<{ bytes: Uint8Array; warnings: string[]; calc: CalcOut }>;
  fmt(n: number): string;
}
export const Engine = EngineJs as unknown as EngineApi;
interface Redaction { pdf: Blob | null; pages: { file: string; n: number; redacted: string }[]; counts: Record<string, number>; names: string[]; ocrUsed: number; ocrFailed: boolean }
const redactFiles = redactFilesJs as unknown as (files: { name: string; blob: Blob }[], o: { names: string[]; status: (t: string, f?: number) => void }) => Promise<Redaction>;
export const LOAN_TYPES: IncomeLoanType[] = ["FNMA", "FHLMC", "FHA", "VA", "USDA"];

export const defaultLoanType = (l: Loan): IncomeLoanType => { const t = mortgageType(l); return t === "FHA" ? "FHA" : t === "VA" ? "VA" : t === "USDA-RD" ? "USDA" : "FNMA"; };
export const incomeDocs = (l: Loan): LoanDoc[] => l.docs.filter((d) => d.folder === "Income and employment" && !/^Redacted income documents/.test(d.name));

const blankJob = (): IncomeJob => ({ borrower: "", employer: "", ytdFrom: "", ytdThrough: "", base: { type: "salary", rate: "", freq: "", hours: "", ytd: "", py1: "", py2: "" }, ot: {}, bonus: {}, comm: {}, other: { label: "" } });
const blankState = (loanType: IncomeLoanType, l: Loan): IncomeCalcState => ({ loanType, fileName: l.id, preparedBy: "", date: "", notes: "", settings: { declinePct: "" }, jobs: [], nti: [], ss: [] });

/** Borrower names on the 1003: used to find names to redact, and to put names back on each job by employer afterwards. */
const borrowerNames = (l: Loan) => l.urla.borrowers.map((b) => fullName(b)).filter(Boolean);
const normCo = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\b(inc|llc|corp|co|company|the|ltd)\b/g, " ").replace(/\s+/g, " ").trim();

export interface RunResult { record: Omit<IncomeRecord, "at" | "by">; redactedPdf: Blob | null; redactedPages: number }

export async function runIncomeCalculator(l: Loan, docs: LoanDoc[], o: { loanType: IncomeLoanType; status: (t: string, f?: number) => void; reader?: IncomeReader }): Promise<RunResult> {
  const reader = o.reader ?? sampleReader;
  // 1. files
  o.status("Collecting the income documents…", 0);
  const files: { name: string; blob: Blob }[] = [], missing: { name: string; why: string }[] = [];
  for (const d of docs) {
    const v = current(d), blob = await loadVersion(l, d, v);
    if (blob) files.push({ name: `${d.name} (${v.fileName})`, blob });
    else missing.push({ name: d.name, why: v.key ? "This file was uploaded in a different browser, so it isn't available here." : "Only the file name was saved for this upload." });
  }
  // 2. redact
  const red: Redaction = files.length ? await redactFiles(files, { names: borrowerNames(l), status: (t, f) => o.status(`Redacting: ${t}`, f == null ? undefined : f * 0.7) }) : { pdf: null, pages: [], counts: {}, names: [], ocrUsed: 0, ocrFailed: false };
  // 3. read the redacted text
  o.status("Reading the redacted documents…", 0.75);
  const read = await reader.read(red.pages.map((p) => ({ file: p.file, n: p.n, redacted: p.redacted })));
  // 4. merge + calculate
  o.status("Calculating income…", 0.9);
  const S = blankState(o.loanType, l);
  const m = (MergeJs as unknown as { merge: (S: IncomeCalcState, docs: unknown[], blank: () => IncomeJob) => { log: string[]; warnings: string[] } }).merge(S, read.filter((d) => d.data), blankJob);
  // put borrower names back from the 1003 (they were redacted off the documents)
  for (const job of S.jobs) {
    if (job.borrower) continue;
    const hit = l.urla.borrowers.findIndex((b) => b.jobs.some((j) => j.employer && normCo(j.employer) === normCo(job.employer)));
    if (hit >= 0) job.borrower = fullName(l.urla.borrowers[hit]);
  }
  const log = m.log.map((t) => t.replace(/\?\s+at/g, "Borrower at"));
  o.status("Done.", 1);
  return {
    record: {
      loanType: o.loanType, state: S, sources: docs.map((d) => d.id),
      redaction: { pages: red.pages.length, counts: red.counts, names: red.names.length, ocrUsed: red.ocrUsed, ocrFailed: red.ocrFailed },
      log, warnings: m.warnings, unread: [...missing, ...read.filter((d) => !d.data).map((d) => ({ name: d.name, why: d.why ?? "Couldn't be read." }))],
    },
    redactedPdf: red.pdf, redactedPages: red.pages.length,
  };
}

/* ---------- exports ---------- */
const safe = (s: string) => s.replace(/[^A-Za-z0-9 _.-]+/g, "").trim() || "Loan";

export async function exportMgic(l: Loan, r: IncomeRecord): Promise<{ blob: Blob; name: string; warnings: string[] }> {
  const JSZip = (await import("jszip")).default;
  const res = await fetch("/templates/mgic-income-worksheet.xlsm");
  if (!res.ok) throw new Error("The MGIC worksheet template didn't load.");
  const zip = await JSZip.loadAsync(await res.arrayBuffer());
  const state = { ...r.state, loanType: r.loanType, fileName: l.id, date: r.at.slice(0, 10) };
  const out = await Engine.fillMGIC(zip, state);
  return { blob: new Blob([out.bytes as BlobPart], { type: "application/vnd.ms-excel.sheet.macroEnabled.12" }), name: `${safe(l.id)} - MGIC Income Worksheet.xlsm`, warnings: out.warnings };
}

export async function exportFindingsPdf(l: Loan, r: IncomeRecord): Promise<{ blob: Blob; name: string }> {
  const { jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;
  const S = { ...r.state, loanType: r.loanType }, c = Engine.compute(S), L = Engine.LOANS[r.loanType], F = Engine.fmt;
  const doc = new jsPDF({ unit: "pt", format: "letter" }), W = doc.internal.pageSize.getWidth(), M = 40;
  type AT = { lastAutoTable: { finalY: number } };
  const last = () => (doc as unknown as AT).lastAutoTable.finalY;
  doc.setFillColor(13, 107, 98); doc.rect(0, 0, W, 6, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.text("Income Calculation Worksheet", M, 42);
  doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(90);
  doc.text(`Program: ${L.name}  ·  Basis: ${L.guide}`, M, 60);
  doc.text(`Loan file: ${l.id}   Run: ${r.at.replace("T", " ").slice(0, 16)}   Calculated from redacted documents (${r.redaction.pages} pages)`, M, 74);
  doc.setTextColor(0); doc.setFont("helvetica", "bold"); doc.setFontSize(14);
  doc.text("Total qualifying income: " + F(c.total) + " / month", M, 100);
  autoTable(doc, { startY: 110, head: [["Borrower", "Monthly qualifying income"]], body: Object.entries(c.byBorrower).map(([n, v]) => [n, F(v)]), theme: "plain", styles: { fontSize: 10, cellPadding: 3 }, headStyles: { fontStyle: "bold", textColor: 90 }, columnStyles: { 1: { halign: "right" } }, margin: { left: M, right: M }, tableWidth: 300 });
  let y = last() + 16;
  const ph = (ln: CalcLine) => (ln.periods ? ln.periods.map((p) => (p.amt ? p.label + ": " + F(p.amt) + (p.key === "YTD" ? " (" + p.months + " mo)" : "") : null)).filter(Boolean).join("\n") : "");
  for (const jc of c.jobs) {
    const rows = jc.lines.filter((x) => !x.empty).map((x) => [x.label, ph(x) || "", x.method + "\n" + x.cite + (x.used.length && x.used[0] !== "RATE" ? "\nPeriods used: " + x.used.map((k) => ({ YTD: "YTD", PY1: "Prior year 1", PY2: "Prior year 2" } as Record<string, string>)[k]).join(", ") : ""), F(x.monthly)]);
    if (!rows.length) continue;
    autoTable(doc, { startY: y, head: [[{ content: `${jc.job.borrower || "Borrower"} — ${jc.job.employer || "Employer"}   (YTD ${jc.job.ytdFrom || "?"} to ${jc.job.ytdThrough || "?"})`, colSpan: 4 }]],
      body: [["Income", "Earnings history", "Method and guideline", "Monthly"], ...rows, ["Employment total", "", "", F(jc.total)]],
      theme: "grid", styles: { fontSize: 8.5, cellPadding: 4, valign: "top" }, headStyles: { fillColor: [21, 19, 18], textColor: 255, fontSize: 10 }, columnStyles: { 0: { cellWidth: 90 }, 1: { cellWidth: 140 }, 3: { halign: "right", cellWidth: 80 } },
      didParseCell: (d) => { if (d.section === "body" && (d.row.index === 0 || d.row.index === rows.length + 1)) d.cell.styles.fontStyle = "bold"; }, margin: { left: M, right: M } });
    y = last() + 6;
    const fl = jc.lines.filter((x) => !x.empty).flatMap((x) => x.flags.map((f) => (f.lv === "stop" ? "NOT COUNTED – " : f.lv === "warn" ? "CHECK – " : "NOTE – ") + x.label + ": " + f.t));
    if (fl.length) { autoTable(doc, { startY: y, body: fl.map((t) => [t]), theme: "plain", styles: { fontSize: 8, cellPadding: 2, textColor: [120, 40, 10] }, margin: { left: M, right: M } }); y = last() + 4; }
    y += 10;
  }
  const notes = [...r.warnings, ...r.unread.map((u) => `${u.name}: ${u.why}`)];
  if (notes.length) { autoTable(doc, { startY: y, head: [["Document findings"]], body: notes.map((t) => [t]), theme: "plain", styles: { fontSize: 8, cellPadding: 2 }, headStyles: { fontStyle: "bold" }, margin: { left: M, right: M } }); y = last() + 12; }
  autoTable(doc, { startY: y, head: [[{ content: L.guide + " — rules applied", colSpan: 2 }]], body: Engine.RULES[r.loanType], theme: "striped", styles: { fontSize: 8.5, cellPadding: 3 }, headStyles: { fillColor: [13, 107, 98], textColor: 255 }, columnStyles: { 0: { cellWidth: 140, fontStyle: "bold" } }, margin: { left: M, right: M } });
  y = last() + 12;
  if (S.notes) { autoTable(doc, { startY: y, head: [["Underwriter notes"]], body: [[S.notes]], theme: "plain", styles: { fontSize: 9 }, headStyles: { fontStyle: "bold" }, margin: { left: M, right: M } }); y = last() + 12; }
  if (y > doc.internal.pageSize.getHeight() - 90) { doc.addPage(); y = 50; }
  doc.setFontSize(9); doc.setFont("helvetica", "normal"); doc.setTextColor(0);
  doc.line(M, y + 30, M + 220, y + 30); doc.text("Underwriter signature / date", M, y + 42);
  doc.setTextColor(120); doc.setFontSize(7.5);
  doc.text("Calculated to the stated guideline summary; verify against the current guide, investor overlays and AUS findings before final approval. Sandbox: sample documents.", M, y + 60, { maxWidth: W - 2 * M });
  return { blob: doc.output("blob"), name: `${safe(l.id)} - Income findings.pdf` };
}
