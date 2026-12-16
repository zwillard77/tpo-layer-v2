/** Sample loan file documents for the synthetic loans. Every file is a generated "SAMPLE" PDF (key "sample:..."). */
import type { DocAuthor, Loan, LoanDoc } from "./types";
import { S } from "../domain/stages";
import { folderForCondition } from "../domain/docs";
import { incomeDocsFor } from "./mockIncomeDocs";

const pdf = (kind: string) => ({ size: 48_000 + (kind.length * 3_117) % 90_000, mime: "application/pdf", key: `sample:${kind}` });

export function mockDocs(l: Loan): LoanDoc[] {
  const docs: LoanDoc[] = [];
  const at = (stage: number, hh = 10) => `${l.stageEntered[Math.min(stage, l.stageEntered.length - 1)] ?? l.stageEntered[0]}T${String(hh).padStart(2, "0")}:15:00`;
  const lender = (id: string, name: string, folder: LoanDoc["folder"], file: string, when: string, by: DocAuthor = "Lender") =>
    docs.push({ id, name, folder, source: "Lender", versions: [{ v: 1, fileName: file, ...pdf(id), at: when, by }] });

  lender("d-1003", "Uniform Residential Loan Application (1003)", "Application", "URLA_initial.pdf", at(0, 9), "Broker");
  if (l.stage >= S.SETUP) docs[0].versions.push({ v: 2, fileName: "URLA_submission.pdf", ...pdf("d-1003-v2"), at: at(S.SETUP, 9), by: "Broker" });
  for (const r of l.credit) lender(`d-credit-${r.id}`, `Credit report ${r.id} (${r.kind === "Original" ? "tri-merge" : r.kind.toLowerCase()})`, "Credit", `credit_${r.id}.pdf`, r.at);
  for (const r of l.aus) lender(`d-aus-${r.id}`, `${r.engine} findings, submission ${r.n}`, "Underwriting", `${r.engine}_findings_${r.n}.pdf`, r.at);
  if (l.stage >= 2) lender("d-le", "Loan Estimate", "Disclosures", "loan_estimate.pdf", at(2));
  if (l.stage >= 3) lender("d-idisc", "Signed initial disclosures", "Disclosures", "initial_disclosures_signed.pdf", at(3, 15));
  if (l.appraisalReceived) lender("d-appr", "Appraisal report (1004)", "Appraisal and property", "appraisal_1004.pdf", `${l.appraisalReceived}T13:40:00`);
  if (l.stage >= S.AWC) lender("d-approval", "Conditional approval", "Underwriting", "conditional_approval.pdf", at(S.AWC, 16));
  if (l.stage >= S.CTC) lender("d-ctc", "Clear to close", "Underwriting", "clear_to_close.pdf", at(S.CTC, 12));
  if (l.cdSent) lender("d-cd", "Closing Disclosure", "Title and closing", "closing_disclosure.pdf", `${l.cdSent}T11:00:00`);

  docs.push(...incomeDocsFor(l));
  for (const c of l.conditions) c.docs.forEach((f, k) => docs.push({
    id: `d-${c.id}-${k}`, name: c.text.length > 60 ? c.text.slice(0, 57) + "..." : c.text, folder: folderForCondition(c.text), source: "Condition", condId: c.id,
    versions: [{ v: 1, fileName: f, ...pdf(c.id), at: `${c.updated}T10:30:00`, by: "Broker" }],
    ...(c.status === "Cleared" ? { review: { status: "Cleared" as const, v: 1, at: `${c.updated}T15:00:00`, by: "Underwriter" as const } } : {}),
    ...(c.status === "Rejected" ? { review: { status: "Rejected" as const, v: 1, at: `${c.updated}T15:00:00`, by: "Underwriter" as const, reason: c.messages.at(-1)?.text ?? "Doesn't meet the condition." } } : {}),
  }));
  return docs;
}
