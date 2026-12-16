import { describe, expect, it } from "vitest";
import { countBiz, deskBiz, toDate, tridBiz, ymd, type Now } from "./calendar";
import { cdWaitEnds, filters, fundingDate, icd, reasons, turn, type Ctx } from "./pipeline";
import { S, closedOut } from "./stages";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import type { Loan } from "../los/types";
import { mockUrla } from "../los/mockUrla";

const at = (day: string, hh = 9, mm = 0): Now => ({ day: toDate(day), mins: hh * 60 + mm });
const ctx = (now: Now, ndSelf = false): Ctx => ({ now, settings: MOCK_SETTINGS, partner: { ...MOCK_PARTNER, perms: { ...MOCK_PARTNER.perms, "Non-Delegated": { ...MOCK_PARTNER.perms["Non-Delegated"], draws: { ...MOCK_PARTNER.perms["Non-Delegated"].draws, "Initial CD": ndSelf } } } } });

const loan = (o: Partial<Loan>): Loan => {
  const l = {
  id: "SBX-TEST01", borrower: "Test Borrower 001", channel: "Wholesale", purpose: "Purchase",
  program: "Conventional 30-yr fixed", amount: 300000, rate: 6.5, loanOfficer: "Test LO",
  stage: S.CTC, stageEntered: Array(S.CTC + 1).fill("2026-11-20"), disclosure: "LE signed", conditions: [], activity: [],
  req: { titleCompany: MOCK_SETTINGS.approvedTitleCompanies[0], titleStatus: "approved", invoices: { appraisal: true, credit: true, title: true }, taxes: true, hoi: true, suspended: "" },
    urla: undefined as unknown as Loan["urla"],
    ...o,
  } as Loan;
  if (!o.urla) l.urla = mockUrla(l);
  return l;
};

describe("business days", () => {
  it("TRID days count Saturdays but not Sundays or holidays", () => {
    expect(tridBiz(toDate("2026-12-05"))).toBe(true);   // Saturday
    expect(tridBiz(toDate("2026-12-06"))).toBe(false);  // Sunday
    expect(tridBiz(toDate("2026-12-25"))).toBe(false);  // Christmas
  });
  it("desk days skip Saturdays and observed holidays", () => {
    expect(deskBiz(toDate("2026-12-05"))).toBe(false);
    expect(deskBiz(toDate("2026-07-03"))).toBe(false);  // July 4 observed on Friday
    expect(countBiz(toDate("2026-12-03"), toDate("2026-12-10"), deskBiz)).toBe(5);
  });
});

describe("Initial CD timing (closing Tue Dec 15 2026, 1-day desk turn, 4 PM CT cutoff)", () => {
  const l = loan({ closing: "2026-12-15", lockExpires: "2026-12-30" });
  it("works back to receive-by Fri Dec 11 and order-by Thu Dec 10", () => {
    const m = icd(l, ctx(at("2026-12-03")))!;
    expect(ymd(m.recBy)).toBe("2026-12-11");
    expect(ymd(m.sendBy)).toBe("2026-12-11");
    expect(ymd(m.orderBy!)).toBe("2026-12-10");
    expect(m.state).toBe("ontrack");
  });
  it("is 'soon' two desk days out", () => expect(icd(l, ctx(at("2026-12-08")))!.state).toBe("soon"));
  it("is due today, and turns red inside 2 hours of cutoff", () => {
    expect(icd(l, ctx(at("2026-12-10", 9)))!.sev).toBe("warn");
    expect(icd(l, ctx(at("2026-12-10", 15)))!.sev).toBe("late");
  });
  it("after cutoff it's missed and shows the earliest possible closing", () => {
    const m = icd(l, ctx(at("2026-12-10", 16, 30)))!;
    expect(m.state).toBe("missed");
    expect(ymd(m.earliestClosing!)).toBe("2026-12-17");
  });
  it("skips Christmas when working back from a Dec 28 closing", () => {
    const m = icd(loan({ closing: "2026-12-28" }), ctx(at("2026-12-03")))!;
    expect(ymd(m.recBy)).toBe("2026-12-23");
    expect(ymd(m.orderBy!)).toBe("2026-12-22");
  });
  it("a self-sending correspondent has no order step", () => {
    const m = icd(loan({ channel: "Non-Delegated", closing: "2026-12-15" }), ctx(at("2026-12-03"), true))!;
    expect(m.orderBy).toBeNull();
    expect(m.head).toMatch(/^Send the ICD by/);
  });
  it("an ordered ICD that lands after send-by is flagged", () => {
    const m = icd({ ...l, icdOrdered: { day: "2026-12-10", mins: 17 * 60 } }, ctx(at("2026-12-10", 17)))!;
    expect(m.state).toBe("ordered");
    expect(m.sev).toBe("late");
    expect(ymd(m.earliestClosing!)).toBe("2026-12-17"); // out Mon Dec 14, +3 TRID days
  });
});

describe("dates that depend on closing", () => {
  it("CD waiting period: sent Fri Dec 4 ends Tue Dec 8", () => expect(ymd(cdWaitEnds(loan({ cdSent: "2026-12-04" }))!)).toBe("2026-12-08"));
  it("refinance funds after rescission: closing Thu Dec 3 funds Tue Dec 8", () =>
    expect(ymd(fundingDate(loan({ purpose: "Refinance", closing: "2026-12-03" }))!)).toBe("2026-12-08"));
});

describe("whose turn", () => {
  it("wholesale Clear to Close is the lender's; non-delegated is the partner's", () => {
    expect(turn(loan({})).key).toBe("lender");
    expect(turn(loan({ channel: "Non-Delegated" })).key).toBe("you");
  });
  it("a rejected condition after submission puts it back on the processor", () => {
    const t = turn(loan({ stage: S.CSU, conditions: [{ id: "c1", group: "PTD", text: "x", status: "Rejected", updated: "2026-12-02", docs: [], messages: [] }] }));
    expect(t.key).toBe("you");
  });
});

describe("synthetic pipeline", () => {
  const today = toDate("2026-12-03");
  const loans = mockLoans(today);
  const c = ctx(at("2026-12-03", 9, 30));
  it("uses only SBX- loan numbers, all unique", () => {
    expect(loans.every((l) => l.id.startsWith("SBX-"))).toBe(true);
    expect(new Set(loans.map((l) => l.id)).size).toBe(loans.length);
  });
  it("closed-out loans never land in the action queue", () =>
    loans.filter(closedOut).forEach((l) => expect(reasons(l, c)).toEqual([])));
  it("covers every ICD state the screen can show", () => {
    const states = new Set(loans.map((l) => icd(l, c)?.state).filter(Boolean));
    for (const s of ["today", "soon", "missed", "ordered", "ontrack"]) expect(states).toContain(s);
  });
  it("every saved filter matches at least one loan", () =>
    filters(c).forEach((f) => expect(loans.some(f.test), f.label).toBe(true)));
});
