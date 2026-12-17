/** Shared synthetic test data for the product-rule checks. Fake loans only (SBX-). */
import { toDate, type Now } from "../lib/domain/calendar";
import type { Ctx } from "../lib/domain/pipeline";
import { S } from "../lib/domain/stages";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../lib/los/mockEncompass";
import { mockUrla } from "../lib/los/mockUrla";
import { estimatedTotal } from "../lib/domain/totalLoan";
import type { Condition, Loan } from "../lib/los/types";
import type { Result } from "../lib/domain/actions";

export const TODAY = "2026-12-03";
export const now = (day = TODAY, hh = 10, mm = 0): Now => ({ day: toDate(day), mins: hh * 60 + mm });
export const ctx = (n: Now = now()): Ctx => ({ now: n, settings: MOCK_SETTINGS, partner: MOCK_PARTNER });
export const clock = { day: () => TODAY, at: () => `${TODAY}T10:00:00` };
export const sampleLoans = () => mockLoans(toDate(TODAY));

export const cond = (id: string, status: Condition["status"], group: Condition["group"] = "PTD"): Condition =>
  ({ id, group, text: `Condition ${id}`, status, updated: "2026-12-01", docs: status === "Outstanding" ? [] : [`${id}.pdf`], messages: [] });

/** A wholesale loan Approved with Conditions, with four conditions in different states. */
export function approvedLoan(o: Partial<Loan> = {}): Loan {
  const l = {
    id: "SBX-CHK001", borrower: "Sample Borrower 001", channel: "Wholesale", purpose: "Purchase",
    program: "Conventional 30-yr fixed", amount: 300000, rate: 6.5, loanOfficer: "Sample LO",
    stage: S.AWC, stageEntered: Array(S.AWC + 1).fill("2026-11-20"), disclosure: "LE signed",
    conditions: [cond("a", "Outstanding"), cond("b", "Outstanding"), cond("c", "Rejected"), cond("d", "Cleared")],
    closing: "2026-12-18", lockExpires: "2026-12-30", activity: [],
    req: { titleCompany: MOCK_SETTINGS.approvedTitleCompanies[0], titleStatus: "approved", invoices: { appraisal: true, credit: true, title: true }, taxes: true, hoi: true, suspended: "" },
    urla: undefined as unknown as Loan["urla"],
    ...o,
  } as Loan;
  if (!o.urla) l.urla = mockUrla(l);
  if (!("totalLoan" in o)) l.totalLoan = { amount: estimatedTotal(l), base: l.amount }; // as Encompass calculated it
  return l;
}

export function ok(r: Result): Loan {
  if (!r.ok) throw new Error(r.error);
  return r.loan;
}
export const statuses = (l: Loan) => Object.fromEntries(l.conditions.map((c) => [c.id, c.status]));

/* ---------- sync engine setup: pretend Encompass + connector + TPO store, on a clock tests can move ---------- */
import { createMockEncompassService } from "../lib/los/mockEncompassService";
import { createMockConnector } from "../lib/los/connector/mock";
import { createMemoryStore } from "../lib/los/store";
import { createSyncEngine, type SyncSettings } from "../lib/los/sync";
import type { Editor } from "../lib/domain/sections";

export const BROKER: Editor = { id: "u-broker-1", name: "Sample Broker", role: "Broker" };
export const PROCESSOR: Editor = { id: "u-proc-1", name: "Sample Processor", role: "Processor" };
/** A lender processor with the file open in Encompass: TPO-layer changes wait and sync later. */
export const LENDER_USER = { id: "lender.processor", name: "Sample Lender Processor", type: "Internal", role: "Processor" };
/** An underwriter with the file open in Encompass: the TPO layer is completely locked (product rule 8). */
export const UNDERWRITER = { id: "lender.uw", name: "Sample Underwriter", type: "Internal", role: "Underwriter" };

export function makeSync(opts: { loans?: Loan[]; lockInfo?: boolean; settings?: Partial<SyncSettings> } = {}) {
  const loans = opts.loans ?? [approvedLoan(), ...sampleLoans()];
  let t = Date.parse(`${TODAY}T16:00:00Z`); // 10:00 AM Central
  const clk = { now: () => t };
  const enc = createMockEncompassService(loans);
  const connector = createMockConnector(enc, { lockInfo: opts.lockInfo });
  const store = createMemoryStore(loans, t);
  const engine = createSyncEngine({ store, connector, clock: clk, settings: opts.settings });
  const advance = (mins: number) => { t += mins * 60_000; };
  return { enc, connector, store, engine, advance, now: () => t };
}
