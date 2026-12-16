/**
 * Dual AUS: a synthetic stand-in for Fannie Mae DU and Freddie Mac LPA.
 * Not the agencies' engines: simple sample rules so the screen and workflow can be built and tested.
 * The real build submits the loan to DU and LPA through Encompass and reads back the findings.
 */
import type { AusEngine, AusFinding, AusRun, DocAuthor, Loan } from "../los/types";
import { urlaNumbers, mortgageType } from "./urla";
import { creditStatus, currentReport } from "./credit";

export const ENGINE_NAME: Record<AusEngine, string> = { DU: "DU (Fannie Mae)", LPA: "LPA (Freddie Mac)" };
export const MAX_RUNS = 30; // per engine, per loan

function hash(s: string) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

/** Money the borrower needs at closing, before any rate-sheet points or credit (the AUS doesn't price the loan). */
export function fundsNeeded(l: Loan): number {
  const n = urlaNumbers(l), bp = l.fees.filter((f) => f.paidBy === "Borrower").reduce((s, f) => s + f.amount, 0);
  return n.A + n.B + n.C + n.D + n.E + bp - (n.I + n.finMI + n.J) - n.L - n.M;
}
/** Months of housing payment (PITIA) left after closing. Retirement counts at 60%. */
export function reservesMonths(l: Loan): number {
  const n = urlaNumbers(l), left = n.liquid + n.retirement * 0.6 - Math.max(0, fundsNeeded(l));
  return n.housing > 0 ? Math.max(0, left / n.housing) : 0;
}
export function ausInputs(l: Loan): AusRun["inputs"] {
  const n = urlaNumbers(l);
  return { amount: l.amount, rate: l.rate, ltv: n.ltv, cltv: n.cltv, dti: n.back, fico: l.fico, reserves: Math.round(reservesMonths(l) * 10) / 10, creditId: currentReport(l)?.id ?? "", program: l.program };
}

/** Why AUS can't run right now, or "" if it can. */
export function cantRun(l: Loan, today: Date): string {
  if (/Non-QM/.test(l.program)) return "Non-QM loans are underwritten manually. DU and LPA don't apply.";
  if (mortgageType(l) === "USDA-RD") return "USDA loans run through GUS, which isn't on this screen yet.";
  if (l.stage >= 10) return "The loan has funded.";
  const cs = creditStatus(l, today);
  if (!cs.report) return "Reissue or order a credit report first.";
  if (cs.expired) return "The credit report has expired. Reissue or order a new one first.";
  const n = urlaNumbers(l);
  if (!(n.income > 0)) return "Add income on the 1003 (section 1) first.";
  if (!(n.value > 0)) return "Add the property value on the 1003 (section 4) first.";
  return "";
}

/** Run one engine on the loan as it is now. Pure: same loan and time in, same findings out. */
export function runEngine(engine: AusEngine, l: Loan, at: string, by: DocAuthor): AusRun {
  const inp = ausInputs(l), type = mortgageType(l), refi = l.purpose !== "Purchase", jumbo = /Jumbo/.test(l.program);
  const occ = l.urla.property.occupancy, units = Number(l.urla.property.units) || 1, cashOut = /cash-?out/i.test(l.urla.l1.refiType);
  const du = engine === "DU", prior = l.aus.filter((r) => r.engine === engine);
  const caseId = prior[0]?.caseId ?? (du ? `${1600000000 + (hash(l.id + "du") % 399999999)}` : `L${(hash(l.id + "lpa") % 0xfffffff).toString(36).toUpperCase().padStart(7, "0")}`);

  // eligibility (sample rules)
  const inel: string[] = [];
  const maxLtv = type === "FHA" ? 0.965 : type === "VA" ? 1.0 : cashOut ? 0.8 : occ === "Investment Property" ? 0.85 : 0.97;
  if (inp.ltv > maxLtv + 1e-9) inel.push(`LTV ${pct(inp.ltv, 2)} is over the ${pct(maxLtv, 1)} maximum for this transaction.`);
  const minFico = type === "FHA" ? 580 : type === "VA" ? 580 : 620;
  if (inp.fico < minFico) inel.push(`Representative score ${inp.fico} is under the ${minFico} minimum.`);
  if (jumbo) inel.push(`Loan amount ${money(inp.amount)} is over the conforming loan limit, so the loan isn't eligible for ${du ? "Fannie Mae" : "Freddie Mac"} purchase. Underwrite to the jumbo investor's guidelines.`);
  const dtiCap = type === "FHA" ? 0.5699 : type === "VA" ? 0.6 : 0.5;

  // risk (sample scorecard; the two engines weigh things differently, which is why lenders run both)
  const w = du ? { dti: 0.9, fico: 0.12, ltv: 0.25, res: 1.0 } : { dti: 0.7, fico: 0.2, ltv: 0.35, res: 0.4 };
  const risk = (inp.dti - 0.36) * 100 * w.dti + (720 - inp.fico) * w.fico + (inp.ltv * 100 - 80) * w.ltv - Math.min(inp.reserves, 6) * w.res;
  const reservesRequired = occ === "Investment Property" || units > 1 ? 6 : occ === "Second Home" ? 2 : risk > 1 ? 2 : 0;
  const shortReserves = inp.reserves + 1e-9 < reservesRequired;
  if (shortReserves) inel.push(`Reserves of ${inp.reserves.toFixed(1)} months are short of the ${reservesRequired} months required.`);
  const approve = inp.dti <= dtiCap && risk < 4;

  const eligible = inel.length === 0;
  const rec = approve ? (du ? `Approve/${eligible ? "Eligible" : "Ineligible"}` : `Accept/${eligible ? "Eligible" : "Ineligible"}`) : du ? "Refer with Caution" : "Caution";
  const status: AusRun["status"] = approve && eligible ? "good" : approve ? "mid" : "bad";

  const valueWaiver = !refi ? inp.ltv <= 0.8 : inp.ltv <= (cashOut ? 0.7 : 0.9);
  const vw = valueWaiver && units === 1 && occ !== "Investment Property" && type === "Conventional" && !jumbo && approve && hash(caseId + (du ? "va" : "ace")) % 3 !== 0;

  const f: AusFinding[] = [];
  if (!approve) f.push({ cat: "Approval conditions", text: inp.dti > dtiCap ? `Debt-to-income ratio of ${pct(inp.dti)} is over the ${pct(dtiCap, 0)} limit for this engine.` : `The loan's overall risk is too high for an ${du ? "Approve" : "Accept"} recommendation. Strengthen reserves, pay down debt or lower the LTV, then rerun.` });
  for (const t of inel) f.push({ cat: "Approval conditions", text: t });
  f.push({ cat: "Income", text: "Verify income with the most recent pay stub(s) covering 30 days and W-2s for the most recent year." });
  if (inp.dti > 0.45) f.push({ cat: "Income", text: `DTI is ${pct(inp.dti)}. Income must be documented exactly as entered; any drop requires a resubmission.` });
  f.push({ cat: "Assets and reserves", text: `Verify ${money(Math.max(0, fundsNeeded(l)))} for closing${reservesRequired ? ` and ${reservesRequired} months of reserves` : ""} with the most recent ${du ? "two months'" : "two months'"} statements.` });
  if (l.urla.gifts?.length) f.push({ cat: "Assets and reserves", text: "Document each gift with a signed gift letter and evidence of transfer." });
  const cr = currentReport(l);
  if (cr?.inquiries90) f.push({ cat: "Credit", text: `${cr.inquiries90} recent credit inquir${cr.inquiries90 > 1 ? "ies" : "y"}: confirm no new debt was opened.` });
  if (cr && cr.utilization > 40) f.push({ cat: "Credit", text: `Revolving utilization is ${cr.utilization}%. ${du ? "DU" : "LPA"} weighed this in the recommendation.` });
  f.push({ cat: "Credit", text: `Credit report ${inp.creditId} must be no more than 120 days old on the note date.` });
  f.push({ cat: "Property", text: vw ? (du ? "Value acceptance (appraisal waiver) offered. Exercise it in the loan file to waive the appraisal." : "Automated Collateral Evaluation (ACE): appraisal waiver eligible.") : "A full appraisal is required." });
  if (type === "VA" && inp.dti > 0.41) f.push({ cat: "Income", text: "DTI is over 41%: VA residual income must exceed the guideline by 20%." });
  if (inp.dti > 0.43 && inp.fico < 680) f.push({ cat: "Red flags", text: "Layered risk: high DTI with a lower credit score." });

  return { id: `${engine}-${prior.length + 1}`, engine, caseId, n: prior.length + 1, at, by, rec, status, eligible, inputs: inp, reservesRequired, valueWaiver: vw, findings: f };
}

export const latestRun = (l: Loan, e: AusEngine): AusRun | undefined => [...l.aus].reverse().find((r) => r.engine === e);

/** What changed since the run that means it should be run again. */
export function staleReasons(l: Loan, r: AusRun): string[] {
  const now = ausInputs(l), was = r.inputs, out: string[] = [];
  if (now.amount !== was.amount) out.push(`Loan amount changed: ${money(was.amount)} → ${money(now.amount)}`);
  if (Math.abs(now.rate - was.rate) > 1e-6) out.push(`Rate changed: ${was.rate.toFixed(3)}% → ${now.rate.toFixed(3)}%`);
  if (Math.abs(now.dti - was.dti) > 0.01) out.push(`DTI changed: ${pct(was.dti)} → ${pct(now.dti)}`);
  if (Math.abs(now.ltv - was.ltv) > 0.001) out.push(`LTV changed: ${pct(was.ltv, 2)} → ${pct(now.ltv, 2)}`);
  if (now.fico !== was.fico) out.push(`Credit score changed: ${was.fico} → ${now.fico}`);
  if (now.creditId !== was.creditId) out.push(`New credit report: ${now.creditId}`);
  if (now.program !== was.program) out.push(`Program changed: ${now.program}`);
  return out;
}

/** The better of the latest DU and LPA results: eligible first, then approve, then appraisal waiver, then fewer conditions. */
export function bestEngine(l: Loan): AusEngine | null {
  const rs = (["DU", "LPA"] as AusEngine[]).map((e) => latestRun(l, e)).filter((r): r is AusRun => !!r);
  if (!rs.length) return null;
  const score = (r: AusRun) => (r.status === "good" ? 100 : r.status === "mid" ? 50 : 0) + (r.valueWaiver ? 10 : 0) - r.findings.length;
  return rs.sort((a, b) => score(b) - score(a))[0].engine;
}

/** Badge for the AUS tab: "!" if the chosen or latest result is a refer/caution, or needs a rerun. */
export function ausFlag(l: Loan): "" | "warn" | "bad" {
  const rs = (["DU", "LPA"] as AusEngine[]).map((e) => latestRun(l, e)).filter((r): r is AusRun => !!r);
  if (!rs.length) return "";
  const chosen = l.ausChoice ? latestRun(l, l.ausChoice) : undefined;
  if (chosen && chosen.status === "bad") return "bad";
  return rs.some((r) => staleReasons(l, r).length) || rs.some((r) => r.status !== "good") ? "warn" : "";
}
