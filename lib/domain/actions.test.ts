import { describe, expect, it } from "vitest";
import { toDate, type Now } from "./calendar";
import { replay, runAction, type ActionRecord, type LoanAction } from "./actions";
import { icd, turn, type Ctx } from "./pipeline";
import { S } from "./stages";
import { MOCK_PARTNER, MOCK_SETTINGS } from "../los/mockEncompass";
import type { Condition, Loan } from "../los/types";
import { mockUrla } from "../los/mockUrla";

const at = (day: string, hh = 9, mm = 0): Now => ({ day: toDate(day), mins: hh * 60 + mm });
const ctx = (now: Now = at("2026-12-03")): Ctx => ({ now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER });
const c = (id: string, status: Condition["status"], group: Condition["group"] = "PTD"): Condition =>
  ({ id, group, text: `Condition ${id}`, status, updated: "2026-12-01", docs: [], messages: [] });
const loan = (o: Partial<Loan> = {}): Loan => {
  const l = {
  id: "SBX-TEST01", borrower: "Test Borrower 001", channel: "Wholesale", purpose: "Purchase",
  program: "Conventional 30-yr fixed", amount: 300000, rate: 6.5, loanOfficer: "Test LO",
  stage: S.AWC, stageEntered: Array(S.AWC + 1).fill("2026-11-20"), disclosure: "LE signed",
  conditions: [c("a", "Outstanding"), c("b", "Rejected"), c("c", "Cleared"), c("f", "Outstanding", "PTF")],
  closing: "2026-12-15", lockExpires: "2026-12-30", activity: [],
  req: { titleCompany: MOCK_SETTINGS.approvedTitleCompanies[0], titleStatus: "approved", invoices: { appraisal: true, credit: true, title: true }, taxes: true, hoi: true, suspended: "" },
    urla: undefined as unknown as Loan["urla"],
    ...o,
  } as Loan;
  if (!o.urla) l.urla = mockUrla(l);
  return l;
};
const run = (l: Loan, a: LoanAction, cx = ctx()) => runAction(l, a, cx);
const ok = (r: ReturnType<typeof run>) => { if (!r.ok) throw new Error(r.error); return r.loan; };

describe("uploading a condition document", () => {
  it("marks an outstanding condition Uploaded, keeps the file name and logs it", () => {
    const l = ok(run(loan(), { type: "uploadCondition", condId: "a", fileName: "voe.pdf" }));
    const x = l.conditions.find((y) => y.id === "a")!;
    expect(x.status).toBe("Uploaded");
    expect(x.docs).toEqual(["voe.pdf"]);
    expect(l.activity.at(-1)!.text).toMatch(/voe\.pdf/);
  });
  it("does not change the original loan", () => {
    const base = loan();
    run(base, { type: "uploadCondition", condId: "a", fileName: "voe.pdf" });
    expect(base.conditions[0].status).toBe("Outstanding");
  });
  it("refuses cleared conditions and non-document files", () => {
    expect(run(loan(), { type: "uploadCondition", condId: "c", fileName: "x.pdf" }).ok).toBe(false);
    expect(run(loan(), { type: "uploadCondition", condId: "a", fileName: "x.exe" }).ok).toBe(false);
  });
  it("refuses any change on a withdrawn loan", () => {
    const l = loan({ side: { type: "Withdrawn", date: "2026-12-01", reason: "x" } });
    expect(run(l, { type: "uploadCondition", condId: "a", fileName: "x.pdf" }).ok).toBe(false);
  });
});

describe("submitting conditions", () => {
  it("uploading alone never submits", () => {
    const l = ok(run(loan(), { type: "uploadCondition", condId: "a", fileName: "a.pdf" }));
    expect(l.conditions.find((x) => x.id === "a")!.status).toBe("Uploaded");
    expect(l.stage).toBe(S.AWC);
    expect(turn(l).detail).toBe("Submit 1 uploaded condition to underwriting");
  });
  it("needs at least one uploaded document", () => expect(run(loan(), { type: "submitConditions" }).ok).toBe(false));
  it("a partial submit moves the loan to Conditions Submitted; the rest stay outstanding", () => {
    const l = ok(run(ok(run(loan(), { type: "uploadCondition", condId: "a", fileName: "a.pdf" })), { type: "submitConditions" }));
    expect(l.conditions.find((x) => x.id === "a")!.status).toBe("Submitted");
    expect(l.conditions.find((x) => x.id === "b")!.status).toBe("Rejected");
    expect(l.stage).toBe(S.CSU);
    expect(l.stageEntered[S.CSU]).toBe("2026-12-03");
  });
  it("at Conditions Submitted, re-uploading one rejected condition and resubmitting sends just that one", () => {
    const csu = loan({ stage: S.CSU, stageEntered: Array(S.CSU + 1).fill("2026-11-20"),
      conditions: [c("a", "Submitted"), c("b", "Rejected"), c("d", "Rejected"), c("e", "Outstanding")] });
    let l = ok(run(csu, { type: "uploadCondition", condId: "b", fileName: "b2.pdf" }));
    l = ok(run(l, { type: "submitConditions" }));
    const st = Object.fromEntries(l.conditions.map((x) => [x.id, x.status]));
    expect(st).toEqual({ a: "Submitted", b: "Submitted", d: "Rejected", e: "Outstanding" });
    expect(l.stage).toBe(S.CSU);
    expect(l.activity.at(-1)!.text).toBe("Resubmitted 1 condition to underwriting");
    expect(l.conditions.find((x) => x.id === "b")!.reason).toBeUndefined();
  });
});

describe("messages", () => {
  it("adds the message to the condition thread", () => {
    const l = ok(run(loan(), { type: "message", condId: "b", text: "  Page 3 attached.  " }));
    expect(l.conditions.find((x) => x.id === "b")!.messages.at(-1)).toMatchObject({ from: "You", text: "Page 3 attached." });
  });
  it("refuses empty messages", () => expect(run(loan(), { type: "message", condId: "b", text: "   " }).ok).toBe(false));
});

describe("ordering the Initial CD", () => {
  it("is blocked until every sign-off item is cleared", () => {
    const l = loan({ req: { ...loan().req, taxes: false } });
    const r = run(l, { type: "orderIcd" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Property taxes/);
    const fixed = ok(run(l, { type: "uploadIcdItem", item: "taxes", fileName: "tax-cert.pdf" }));
    expect(fixed.req.taxes).toBe(true);
  });
  it("records the order time, which the deadline tracker then uses", () => {
    const l = ok(run(loan(), { type: "orderIcd" }, ctx(at("2026-12-10", 15, 30))));
    expect(l.icdOrdered).toEqual({ day: "2026-12-10", mins: 15 * 60 + 30 });
    expect(icd(l, ctx(at("2026-12-10", 15, 31)))!.state).toBe("ordered");
    expect(run(l, { type: "orderIcd" }).ok).toBe(false);
  });
});

describe("lock requests", () => {
  it("asks for a lock on a floating loan, an extension on a locked one, and only once", () => {
    const floating = ok(run(loan({ lockExpires: undefined }), { type: "requestLock" }));
    expect(floating.lockRequest!.kind).toBe("lock");
    const ext = ok(run(loan(), { type: "requestLock" }));
    expect(ext.lockRequest!.kind).toBe("extension");
    expect(run(ext, { type: "requestLock" }).ok).toBe(false);
  });
});

describe("replaying saved actions", () => {
  it("rebuilds the same loan, and skips actions for loans or conditions that no longer exist", () => {
    const base = loan();
    const r1 = run(base, { type: "uploadCondition", condId: "a", fileName: "a.pdf" });
    const recs: ActionRecord[] = [r1.record!, { loanId: "SBX-GONE", action: { type: "orderIcd" }, at: "2026-12-03T09:00", mins: 540 },
      { loanId: base.id, action: { type: "uploadCondition", condId: "zzz", fileName: "z.pdf" }, at: "2026-12-03T09:00", mins: 540 }];
    const [out] = replay([base], recs);
    expect(out.conditions.find((x) => x.id === "a")!.status).toBe("Uploaded");
    expect(out.activity).toHaveLength(1);
  });
});
