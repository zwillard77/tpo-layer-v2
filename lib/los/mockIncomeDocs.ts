/**
 * Synthetic income documents for the sample loans: a current pay stub for every job on the 1003, plus either
 * a VOE (jobs with overtime, bonus or commission) or the two prior years' W-2s. Figures follow the 1003 income.
 * Every document is marked SAMPLE and carries made-up identifiers (SSNs in the never-issued 9xx range, fake EINs),
 * so the redaction step has something to find. No real person or employer.
 */
import type { DocVersion, Loan, LoanDoc } from "./types";
import { num } from "../domain/urla";

type Line = { text: string; size?: number; gap?: number };
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function hash(s: string) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const iso = (d: Date) => d.toISOString().slice(0, 10);

interface JobFacts {
  b: number; j: number; name: string; employer: string; empAddr: string; homeAddr: string; ssn: string; ein: string; empId: string; phone: string;
  hire: string; hourly: boolean; rate: number; hours: number; periodAmt: number; Y: number; thru: string; start: string; payDate: string;
  ytd: { base: number; ot: number; bonus: number; comm: number }; py1: { base: number; ot: number; bonus: number; comm: number }; py2: { base: number; ot: number; bonus: number; comm: number };
  variable: boolean; declining: boolean;
}

/** The facts behind one job's documents. Deterministic: same loan, same documents. */
function facts(l: Loan, b: number, j: number): JobFacts | null {
  const bo = l.urla.borrowers[b], job = bo?.jobs[j];
  if (!bo || !job || job.selfEmployed || !job.employer) return null;
  const h = hash(l.id + b + j), base = num(job.base), ot = num(job.overtime), bonus = num(job.bonus), comm = num(job.commission);
  if (!(base > 0)) return null;
  // documents collected about a week before the application date; pay period ends on a Friday, biweekly
  const app = new Date(`${l.stageEntered[0]}T12:00:00Z`); app.setUTCDate(app.getUTCDate() - 7);
  while (app.getUTCDay() !== 5) app.setUTCDate(app.getUTCDate() - 1);
  const thru = iso(app), Y = app.getUTCFullYear(), s = new Date(app); s.setUTCDate(s.getUTCDate() - 13); const pay = new Date(app); pay.setUTCDate(pay.getUTCDate() + 6);
  const jan1 = Date.UTC(Y, 0, 1), m = (app.getTime() - jan1) / (365.25 / 12 * 86400000) + 1 / 30; // months worked this year
  const [mm, dd, yy] = job.startDate.split("/"), hire = yy ? `${yy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}` : `${Y - 6}-03-15`;
  const hourly = ot > 0 || h % 3 === 0, rate = hourly ? Math.round(((base * 12) / 2080) * 100) / 100 : Math.round(((base * 12) / 26) * 100) / 100;
  const declining = ot > 0 && h % 4 === 0;
  const r = (n: number) => Math.round(n * 100) / 100;
  const ytd = { base: r(base * m), ot: r(ot * m * (declining ? 0.72 : 1.02)), bonus: app.getUTCMonth() >= 2 ? r(bonus * 12) : 0, comm: r(comm * m) };
  const py1 = { base: r(base * 12 * 0.97), ot: r(ot * 12 * (declining ? 1.0 : 0.98)), bonus: r(bonus * 12 * 0.96), comm: r(comm * 12 * 0.97) };
  const py2 = { base: r(base * 12 * 0.94), ot: r(ot * 12 * 0.95), bonus: r(bonus * 12 * 0.9), comm: r(comm * 12 * 0.93) };
  const name = [bo.first, bo.middle?.[0], bo.last].filter(Boolean).join(" ");
  const homeAddr = `${bo.current.street}${bo.current.unit ? " " + bo.current.unit : ""}, ${bo.current.city}, ${bo.current.state} ${bo.current.zip}`;
  const empAddr = job.street ? `${job.street}, ${job.city}, ${job.state} ${job.zip}` : "400 Commerce Street, Dallas, TX 75201";
  return {
    b, j, name, employer: job.employer, empAddr, homeAddr,
    ssn: `9${String(10 + (h % 89))}-${String(10 + ((h >>> 8) % 89))}-${bo.ssnLast4 || String(1000 + (h % 8999))}`,
    ein: `${String(10 + ((h >>> 4) % 89))}-${String(1000000 + (h % 8999999))}`, empId: String(10000 + (h % 89999)), phone: `(555) 01${String(h % 10)}-${String(1000 + (h % 8999))}`,
    hire, hourly, rate, hours: 80, periodAmt: hourly ? r(rate * 80) : rate, Y, thru, start: iso(s), payDate: iso(pay), ytd, py1, py2,
    variable: ot > 0 || bonus > 0 || comm > 0, declining,
  };
}

export function incomeDocsFor(l: Loan): LoanDoc[] {
  const out: LoanDoc[] = [];
  l.urla.borrowers.forEach((bo, b) => bo.jobs.forEach((_, j) => {
    const f = facts(l, b, j); if (!f) return;
    const at = `${l.stageEntered[0]}T09:${String(10 + b * 10 + j).padStart(2, "0")}:00`;
    const v = (kind: string, file: string): DocVersion => ({ v: 1, fileName: file, size: 40_000 + (hash(kind + file) % 20_000), mime: "application/pdf", key: `sample:income:${kind}:${b}:${j}`, at, by: "Broker" });
    const short = f.employer.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 24);
    out.push({ id: `d-inc-ps-${b}-${j}`, name: `Pay stub, ${f.employer} (${f.thru})`, folder: "Income and employment", source: "Direct upload", versions: [v("paystub", `paystub_${short}.pdf`)] });
    if (f.variable) out.push({ id: `d-inc-voe-${b}-${j}`, name: `Verification of employment, ${f.employer}`, folder: "Income and employment", source: "Direct upload", versions: [v("voe", `VOE_${short}.pdf`)] });
    else for (const k of [1, 2]) out.push({ id: `d-inc-w2${k}-${b}-${j}`, name: `W-2 ${f.Y - k}, ${f.employer}`, folder: "Income and employment", source: "Direct upload", versions: [v(`w2-${k}`, `W2_${f.Y - k}_${short}.pdf`)] });
  }));
  return out;
}

/** Text lines for a sample income document key ("sample:income:<kind>:<b>:<j>"), or null if it isn't one. */
export function incomeDocLines(l: Loan, key: string): Line[] | null {
  const m = /^sample:income:([a-z0-9-]+):(\d+):(\d+)$/.exec(key);
  if (!m) return null;
  const f = facts(l, +m[2], +m[3]); if (!f) return null;
  const head: Line[] = [{ text: "SAMPLE ONLY - fictitious data, not a real person or employer", size: 8, gap: 0 }];
  if (m[1] === "paystub") return [...head,
    { text: "EARNINGS STATEMENT", size: 16, gap: 26 },
    { text: `Employer: ${f.employer}` }, { text: `Employer address: ${f.empAddr}` },
    { text: `Employee name: ${f.name}`, gap: 26 }, { text: f.homeAddr }, { text: `Social Security number: ${f.ssn}` }, { text: `Employee ID: ${f.empId}` },
    { text: `Pay frequency: Biweekly`, gap: 26 }, { text: `Pay period: ${f.start} to ${f.thru}` }, { text: `Pay date: ${f.payDate}` }, { text: `Hire date: ${f.hire}` },
    { text: `Rate type: ${f.hourly ? "Hourly" : "Salary"}`, gap: 26 }, { text: `Regular rate: ${f.hourly ? f.rate.toFixed(2) : (f.rate / 80).toFixed(4)}` },
    { text: `Regular hours this period: ${f.hours.toFixed(2)}` }, { text: `Regular pay this period: ${money(f.periodAmt)}` },
    { text: `YTD regular: ${money(f.ytd.base)}`, gap: 26 }, { text: `YTD overtime: ${money(f.ytd.ot)}` }, { text: `YTD bonus: ${money(f.ytd.bonus)}` }, { text: `YTD commission: ${money(f.ytd.comm)}` },
    { text: `YTD gross: ${money(f.ytd.base + f.ytd.ot + f.ytd.bonus + f.ytd.comm)}` },
    { text: `Direct deposit to account ****${String(1000 + (hash(f.ssn) % 8999))}`, gap: 26 },
  ];
  if (m[1] === "voe") return [...head,
    { text: "REQUEST FOR VERIFICATION OF EMPLOYMENT (sample Form 1005)", size: 14, gap: 26 },
    { text: `Employer: ${f.employer}` }, { text: `Employer address: ${f.empAddr}` }, { text: `Employer phone: ${f.phone}` },
    { text: `Employee name: ${f.name}`, gap: 26 }, { text: `Social Security number: ${f.ssn}` },
    { text: `Date of hire: ${f.hire}`, gap: 26 }, { text: `Present base pay: ${f.hourly ? f.rate.toFixed(2) + " Hourly" : money(f.rate) + " Biweekly"}` },
    { text: `Pay frequency: Biweekly` }, { text: `Average hours per week: ${f.hourly ? (40 + (f.ytd.ot > 0 ? 4 : 0)).toFixed(1) : "40.0"}` },
    { text: `Earnings year to date through: ${f.thru}` },
    { text: "Earnings by year: Base | Overtime | Bonus | Commission", gap: 26 },
    { text: `${f.Y} YTD: ${money(f.ytd.base)} | ${money(f.ytd.ot)} | ${money(f.ytd.bonus)} | ${money(f.ytd.comm)}` },
    { text: `${f.Y - 1}: ${money(f.py1.base)} | ${money(f.py1.ot)} | ${money(f.py1.bonus)} | ${money(f.py1.comm)}` },
    { text: `${f.Y - 2}: ${money(f.py2.base)} | ${money(f.py2.ot)} | ${money(f.py2.bonus)} | ${money(f.py2.comm)}` },
    { text: "Probability of continued employment: Good", gap: 26 },
  ];
  const k = m[1] === "w2-1" ? 1 : m[1] === "w2-2" ? 2 : 0;
  if (!k) return null;
  const p = k === 1 ? f.py1 : f.py2, wages = p.base + p.ot + p.bonus + p.comm, d401 = Math.round(wages * 0.05 * 100) / 100;
  return [...head,
    { text: `Form W-2 Wage and Tax Statement ${f.Y - k}`, size: 15, gap: 26 },
    { text: `a Employee's social security number: ${f.ssn}`, gap: 22 }, { text: `b Employer identification number (EIN): ${f.ein}` },
    { text: `c Employer's name: ${f.employer}` }, { text: `Employer's address: ${f.empAddr}` }, { text: `d Control number: ${String(hash(f.ein) % 9_000_000_000 + 1_000_000_000)}` },
    { text: `e Employee's name: ${f.name}`, gap: 22 }, { text: `f Employee's address: ${f.homeAddr}` },
    { text: `1 Wages, tips, other compensation: ${money(wages - d401)}`, gap: 22 }, { text: `2 Federal income tax withheld: ${money(Math.round(wages * 0.11 * 100) / 100)}` },
    { text: `3 Social security wages: ${money(wages)}` }, { text: `5 Medicare wages and tips: ${money(wages)}` }, { text: `12a D ${money(d401)}` },
  ];
}
