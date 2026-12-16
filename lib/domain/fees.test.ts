import { describe, expect, it } from "vitest";
import { toDate, type Now } from "./calendar";
import { runAction } from "./actions";
import type { Ctx } from "./pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "../pricing/config";
import { pointsAndFees } from "../compliance/compliance";
import { FEE_CATALOG, disclosed, feeFromCatalog, feeTotals, tolOf, tolerance, writtenList } from "./fees";
import type { Loan } from "../los/types";

const today = toDate("2026-12-03");
const ctx: Ctx = { now: { day: today, mins: 600 } as Now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing: defaultConfig(today) };
const loans = mockLoans(today);
const byName = (n: string) => loans.find((l) => l.borrower.includes(n))!;
const list = writtenList(MOCK_SETTINGS.approvedTitleCompanies);
const run = (l: Loan, a: Parameters<typeof runAction>[1]) => { const r = runAction(l, a, ctx); if (!r.ok) throw new Error(r.error); return r.loan; };

describe("fee catalog and sample fees", () => {
  it("has 55 catalog fees, every loan has fees, and before changes the Loan Estimate equals the current amount", () => {
    expect(FEE_CATALOG.length).toBe(55);
    for (const l of loans) {
      expect(l.fees.length).toBeGreaterThan(8);
      if (!l.borrower.includes("Foster")) for (const f of l.fees) expect(f.le).toBe(f.amount);
    }
  });
  it("totals by payer", () => {
    const l = byName("Okafor"), t = feeTotals(l);
    expect(t.all).toBeCloseTo(l.fees.reduce((s, f) => s + f.amount, 0), 2);
    expect(t.borrower).toBeCloseTo(t.all, 2);
  });
});

describe("tolerance (TRID 0% and 10% buckets)", () => {
  it("a sample loan with no changes is within tolerance", () => {
    expect(tolerance(byName("Okafor"), list).total).toBe(0);
  });
  it("Foster: appraisal +$75 is a 0% cure; title settlement up $300 pushes the 10% bucket over", () => {
    const l = byName("Foster"), t = tolerance(l, list);
    expect(t.zero).toBe(75);
    expect(t.zeroItems.map((z) => z.name)).toEqual(["Appraisal fee"]);
    expect(t.tenCur - t.tenLE).toBeCloseTo(300, 2);
    expect(t.ten).toBeCloseTo(t.tenCur - t.tenLE * 1.1, 2);
    expect(t.ten).toBeGreaterThan(0);
    expect(t.total).toBeCloseTo(t.zero + t.ten, 2);
  });
  it("a 10% increase within the bucket needs no cure", () => {
    let l = byName("Okafor");
    const f = l.fees.find((x) => x.name === "Title: settlement fee")!;
    l = run(l, { type: "setFee", id: f.id, field: "amount", value: 700 });
    expect(tolerance(l, list).ten).toBe(0);
  });
  it("a shoppable service from a provider off the written list has no limit", () => {
    let l = byName("Foster");
    const f = l.fees.find((x) => x.name === "Title: settlement fee")!;
    expect(tolOf(f, list)).toBe("10%");
    l = run(l, { type: "setFee", id: f.id, field: "provider", value: "First Harbor Settlement Services" });
    expect(tolOf(l.fees.find((x) => x.id === f.id)!, list)).toBe("No limit");
    expect(tolerance(l, list).ten).toBe(0);
  });
  it("only borrower-paid fees count: moving the appraisal to the seller clears the 0% cure", () => {
    let l = byName("Foster");
    const f = l.fees.find((x) => x.name === "Appraisal fee")!;
    l = run(l, { type: "setFee", id: f.id, field: "paidBy", value: "Seller" });
    expect(tolerance(l, list).zero).toBe(0);
  });
  it("a fee added after the Loan Estimate counts in full (0%) or adds to the 10% bucket", () => {
    let l = byName("Okafor");
    expect(disclosed(l)).toBe(true);
    l = run(l, { type: "addFee", fee: feeFromCatalog(l, "Appraisal desk review")! });
    const added = l.fees.at(-1)!;
    expect(added.le).toBeNull();
    expect(tolerance(l, list).zero).toBe(150);
  });
});

describe("fee actions", () => {
  it("before disclosure, the estimate moves with the fee and added fees aren't flagged", () => {
    let l = byName("Luis Ortega");
    expect(disclosed(l)).toBe(false);
    const f = l.fees.find((x) => x.name === "Appraisal fee")!;
    l = run(l, { type: "setFee", id: f.id, field: "amount", value: 800 });
    expect(l.fees.find((x) => x.id === f.id)!.le).toBe(800);
    l = run(l, { type: "addFee", fee: feeFromCatalog(l, "Survey fee")! });
    expect(l.fees.at(-1)!.le).toBe(450);
  });
  it("adds a custom fee, renames and removes fees, and logs each change", () => {
    let l = byName("Okafor");
    l = run(l, { type: "addFee", fee: { sec: "H", name: "  Moving credit ", amount: 300, provider: "", paidBy: "Seller", affiliate: false, cat: "other", tol: "No limit", custom: true } });
    const c = l.fees.at(-1)!;
    expect(c.name).toBe("Moving credit");
    l = run(l, { type: "setFee", id: c.id, field: "name", value: "Moving allowance" });
    expect(l.fees.at(-1)!.name).toBe("Moving allowance");
    l = run(l, { type: "removeFee", id: c.id });
    expect(l.fees.some((x) => x.id === c.id)).toBe(false);
    expect(l.activity.slice(-3).map((a) => a.text)).toEqual(["Fee added: Moving credit ($300)", "Fee changed: Moving credit (renamed to Moving allowance)", "Fee removed: Moving allowance"]);
  });
  it("refuses bad input and funded loans", () => {
    const l = byName("Okafor"), f = l.fees[0];
    expect(runAction(l, { type: "setFee", id: f.id, field: "amount", value: -5 }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "setFee", id: f.id, field: "paidBy", value: "Nobody" }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "addFee", fee: { ...feeFromCatalog(l, "Survey fee")!, name: " " } }, ctx).ok).toBe(false);
    const funded = byName("Wes Callahan");
    expect(runAction(funded, { type: "removeFee", id: funded.fees[0].id }, ctx).ok).toBe(false);
  });
  it("fee changes flow into points and fees", () => {
    let l = byName("Okafor");
    const before = pointsAndFees(l, ctx.pricing!, l.rate, 2026).total;
    l = run(l, { type: "addFee", fee: feeFromCatalog(l, "Admin fee")! });
    expect(pointsAndFees(l, ctx.pricing!, l.rate, 2026).total).toBeCloseTo(before + 295, 2);
  });
});
