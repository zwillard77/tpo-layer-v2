import { describe, expect, it } from "vitest";
import { toDate, type Now } from "../domain/calendar";
import { isLocked, lockExpired, runAction } from "../domain/actions";
import type { Ctx } from "../domain/pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "./config";
import { quote } from "./engine";
import { scenarioFromLoan } from "./scenario";
import type { Loan } from "../los/types";

const today = toDate("2026-12-03");
const now: Now = { day: today, mins: 600 };
const pricing = defaultConfig(today);
const ctx: Ctx = { now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing };
const loans = mockLoans(today);
const byName = (n: string) => loans.find((l) => l.borrower.includes(n))!;
const ok = (r: ReturnType<typeof runAction>) => { if (!r.ok) throw new Error(r.error); return r.loan; };
const lockAt = (l: Loan, rate = l.rate, days = 30) => {
  const q = quote(pricing, scenarioFromLoan(l), l.productId, rate, { lockDays: days });
  return runAction(l, { type: "lockLoan", productId: l.productId, rate, days, sheetId: pricing.sheet.id, base: q.base, adj: q.adj, comp: q.comp, final: q.final }, ctx);
};

describe("sample loans", () => {
  it("locked sample loans carry a price snapshot; floating ones don't", () => {
    expect(byName("Okafor").lock?.final).toBeGreaterThan(95);
    expect(byName("Luis Ortega").lock).toBeUndefined();
    expect(lockExpired(byName("Brianna"), ctx)).toBe(true);
  });
  it("the 1003 feeds the scenario", () => {
    const s = scenarioFromLoan(byName("Okafor"));
    expect(s.amount).toBe(538000); expect(s.purpose).toBe("Purchase"); expect(s.dti).toBeGreaterThan(0.25);
  });
});

describe("locking", () => {
  it("locks a floating loan: rate, product, expiry and snapshot", () => {
    const l = ok(lockAt(byName("Luis Ortega"), 6.5, 45));
    expect(isLocked(l, ctx)).toBe(true);
    expect(l.rate).toBe(6.5);
    expect(l.lockExpires).toBe("2027-01-17");
    expect(l.lock!.adj.length).toBeGreaterThan(0);
    expect(l.activity.at(-1)!.text).toMatch(/^Locked Conventional 30-yr fixed at 6\.500% for 45 days/);
  });
  it("refuses a lock on a locked loan, an expired lock, an ineligible product, or an unlisted lock period", () => {
    expect(lockAt(byName("Okafor")).ok).toBe(false);
    expect(lockAt(byName("Brianna")).ok).toBe(false);
    const fha = runAction(byName("Luis Ortega"), { type: "selectRate", productId: "V30", rate: 6 }, ctx);
    expect(fha.ok).toBe(false); if (!fha.ok) expect(fha.error).toMatch(/VA eligibility/);
    expect(lockAt(byName("Luis Ortega"), 6.5, 21).ok).toBe(false);
  });
  it("extends within the limit and charges the cost", () => {
    const l0 = byName("Okafor"), f0 = l0.lock!.final;
    const l = ok(runAction(l0, { type: "extendLock", days: 15, cost: 0.225 }, ctx));
    expect(l.lock!.final).toBeCloseTo(f0 - 0.225, 6);
    expect(runAction(l, { type: "extendLock", days: 16, cost: 0.24 }, ctx).ok).toBe(false); // 31 > 30 max
  });
  it("relocks only after expiry", () => {
    expect(runAction(byName("Okafor"), { type: "relock", days: 30, sheetId: "x", base: 100, adj: [], comp: 0, final: 100 }, ctx).ok).toBe(false);
    const l = ok(runAction(byName("Brianna"), { type: "relock", days: 30, sheetId: pricing.sheet.id, base: 100, adj: [], comp: 0, final: 99.5 }, ctx));
    expect(l.lock!.relocked).toBe(true); expect(isLocked(l, ctx)).toBe(true);
  });
  it("loan amount changes only while floating, and reprice the scenario", () => {
    const l = ok(runAction(byName("Luis Ortega"), { type: "setLoanAmount", amount: 300000 }, ctx));
    expect(scenarioFromLoan(l).amount).toBe(300000);
    expect(runAction(byName("Okafor"), { type: "setLoanAmount", amount: 500000 }, ctx).ok).toBe(false);
  });
  it("pricing inputs save by key and type", () => {
    const l = ok(runAction(byName("Luis Ortega"), { type: "setPricing", key: "ami100", value: true }, ctx));
    expect(scenarioFromLoan(l).ami100).toBe(true);
    expect(runAction(l, { type: "setPricing", key: "ami100", value: "yes" }, ctx).ok).toBe(false);
  });
});
