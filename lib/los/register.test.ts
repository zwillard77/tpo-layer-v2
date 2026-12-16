import { describe, expect, it } from "vitest";
import { toDate, type Now } from "../domain/calendar";
import { registerLoan, replay, runAction } from "../domain/actions";
import type { Ctx } from "../domain/pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "./mockEncompass";
import { defaultConfig } from "../pricing/config";
import { exportMismo, importMismo } from "./mismo";
import { blankUrla, draftProblems, type NewLoanDraft } from "./register";
import { fullName, jobIncome, urlaNumbers } from "../domain/urla";
import { PRODUCTS } from "../pricing/products";

const today = toDate("2026-12-10");
const ctx: Ctx = { now: { day: today, mins: 615 } as Now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing: defaultConfig(today) };
const loans = mockLoans(today);
const income = (bs: { jobs: Parameters<typeof jobIncome>[0][] }[]) => bs.reduce((s, b) => s + b.jobs.reduce((t, j) => t + jobIncome(j), 0), 0);

describe("MISMO 3.4 round trip", () => {
  it("every sample loan exports and imports back with the same key data", () => {
    for (const l of loans) {
      const { draft, warnings } = importMismo(exportMismo(l), `${l.id}.xml`);
      expect(warnings.filter((w) => !/loan originator/.test(w))).toEqual([]);
      expect(draft.amount).toBe(l.amount);
      expect(draft.purpose).toBe(l.purpose);
      expect(draft.rate).toBeCloseTo(l.rate, 3);
      expect(PRODUCTS.find((p) => p.id === draft.productId)!.type).toBe(PRODUCTS.find((p) => p.id === l.productId)!.type === "Jumbo" ? "Conventional" : PRODUCTS.find((p) => p.id === l.productId)!.type);
      expect(draft.urla.borrowers.map(fullName)).toEqual(l.urla.borrowers.map(fullName));
      expect(draft.urla.borrowers.map((b) => b.ssnLast4)).toEqual(l.urla.borrowers.map((b) => b.ssnLast4));
      const p = draft.urla.property, q = l.urla.property;
      expect([p.street, p.city, p.state, p.zip, p.county, p.occupancy]).toEqual([q.street, q.city, q.state, q.zip, q.county, q.occupancy]);
      expect(Number(p.value.replace(/,/g, ""))).toBe(Number(q.value.replace(/,/g, "")));
      expect(income(draft.urla.borrowers)).toBeCloseTo(income(l.urla.borrowers), 0);
      expect(draft.urla.assets.length).toBe(l.urla.assets.length);
      expect(draft.urla.liabilities.length).toBe(l.urla.liabilities.length);
      expect(draft.loanOfficer).toBe(l.loanOfficer);
    }
  });
  it("never keeps a full SSN, even if the file has one", () => {
    const xml = exportMismo(loans[0]).replace(/XXXXX(\d{4})/, "123-45-$1");
    const { draft } = importMismo(xml);
    expect(JSON.stringify(draft)).not.toContain("123-45");
    expect(draft.urla.borrowers[0].ssnLast4).toBe(loans[0].urla.borrowers[0].ssnLast4);
  });
  it("reads namespace-prefixed files from other systems", () => {
    const xml = exportMismo(loans[1]).replace(/<(\/?)([A-Z_]+)([ >])/g, "<$1mismo:$2$3").replace('<mismo:MESSAGE xmlns=', '<mismo:MESSAGE xmlns:mismo=');
    expect(importMismo(xml).draft.amount).toBe(loans[1].amount);
  });
  it("explains files it can't use", () => {
    expect(() => importMismo("not xml <<<")).toThrow();
    expect(() => importMismo("<?xml version='1.0'?><ROOT/>")).toThrow(/MISMO/);
    expect(() => importMismo("<MESSAGE><DEAL_SETS/></MESSAGE>")).toThrow(/No loan/);
  });
});

describe("registering a loan", () => {
  const scratch = (): NewLoanDraft => {
    const urla = blankUrla();
    Object.assign(urla.borrowers[0], { first: "Jamie", last: "Sample" });
    Object.assign(urla.property, { street: "12 Example Ct", city: "Evanston", state: "il", zip: "60201", county: "Cook", value: "400,000", salesPrice: "400,000" });
    return { source: "Manual", channel: "Wholesale", purpose: "Purchase", productId: "C30", amount: 320000, rate: 0, loanOfficer: "Jordan Pike", urla, notes: [] };
  };
  it("checks the basics", () => {
    expect(draftProblems(scratch())).toEqual([]);
    const d = scratch(); d.amount = 0; d.urla.borrowers[0].last = ""; d.urla.property.salesPrice = "";
    expect(draftProblems(d).length).toBe(3);
  });
  it("registers at Loan Registered, survives a reload (replay), and works with the rest of the app", () => {
    const r = registerLoan(loans, scratch(), ctx);
    if (!r.ok) throw new Error(r.error);
    expect(r.loan.id).toBe("SBX-270001");
    expect(r.loan.stage).toBe(0);
    expect(r.loan.borrower).toBe("Jamie Sample");
    expect(r.loan.urla.property.state).toBe("IL");
    expect(r.loan.rate).toBe(PRODUCTS.find((p) => p.id === "C30")!.par);
    expect(urlaNumbers(r.loan).ltv).toBeCloseTo(0.8, 3);
    const again = replay(loans, [r.record]);
    expect(again[0].id).toBe("SBX-270001");
    expect(again.length).toBe(loans.length + 1);
    // the next registration gets the next number
    const r2 = registerLoan(again, scratch(), ctx);
    expect(r2.ok && r2.loan.id).toBe("SBX-270002");
    // and the new loan takes normal actions
    const s = runAction(again[0], { type: "orderCredit", vendor: "Tri-State Credit Services" }, ctx);
    expect(s.ok).toBe(true);
    if (s.ok) expect(s.loan.fico).toBeGreaterThan(600);
  });
  it("a MISMO import registers too", () => {
    const { draft } = importMismo(exportMismo(loans[3]), "x.xml");
    const r = registerLoan(loans, draft, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.loan.activity[0].text).toMatch(/MISMO 3.4 file x\.xml/);
  });
});
