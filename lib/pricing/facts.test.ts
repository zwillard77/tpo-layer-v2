import { describe, expect, it } from "vitest";
import { toDate, type Now } from "../domain/calendar";
import { runAction, type LoanAction } from "../domain/actions";
import type { Ctx } from "../domain/pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "./config";
import { isLocked } from "../domain/actions";
import { urlaNumbers } from "../domain/urla";
import type { Loan } from "../los/types";
import { ltvBasis } from "./basis";
import { eligibility, adjustments, ratios } from "./engine";
import { productById } from "./products";
import { scenarioFromLoan } from "./scenario";
import { currentFact } from "./facts";

const today = toDate("2026-12-09");
const ctx: Ctx = { now: { day: today, mins: 600 } as Now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing: defaultConfig(today) };
const cfg = ctx.pricing!;
const loans = mockLoans(today);
const run = (l: Loan, a: LoanAction) => { const r = runAction(l, a, ctx); if (!r.ok) throw new Error(r.error); return r.loan; };
const set = (l: Loan, ...facts: Extract<LoanAction, { type: "setPricingFact" }>["fact"][]) => facts.reduce((x, fact) => run(x, { type: "setPricingFact", fact }), l);
const open = (l: Loan) => l.stage < 8 && !l.side && !isLocked(l, ctx);
const buy = loans.find((l) => open(l) && l.purpose === "Purchase" && l.stage < 2)!;
const refi = set(buy, { k: "purpose", v: "Rate/term refinance" }); // the sample has no unlocked refinance, so make one

describe("LTV basis", () => {
  const b = { purchase: true, txn: "Standard" as const, value: 356000, sales: 354000, reno: 0, lot: 0, build: 0 };
  it("standard: lower of price and value; refinance: value", () => {
    expect(ltvBasis(b).basis).toBe(354000);
    expect(ltvBasis({ ...b, purchase: false, sales: 0 }).basis).toBe(356000);
  });
  it("renovation purchase: lower of as-completed value and price plus renovation", () => {
    expect(ltvBasis({ ...b, txn: "Renovation", value: 420000, reno: 50000 }).basis).toBe(404000); // 354k + 50k < 420k
    expect(ltvBasis({ ...b, txn: "Renovation", value: 390000, reno: 50000 }).basis).toBe(390000); // value is lower
    expect(ltvBasis({ ...b, txn: "Renovation", purchase: false, sales: 0, value: 390000, reno: 50000 }).basis).toBe(390000);
  });
  it("construction purchase: lower of as-completed value and lot plus construction; owns the lot: as-completed value", () => {
    expect(ltvBasis({ ...b, txn: "Construction", sales: 0, value: 450000, lot: 80000, build: 340000 }).basis).toBe(420000);
    expect(ltvBasis({ ...b, txn: "Construction", sales: 0, value: 400000, lot: 80000, build: 340000 }).basis).toBe(400000);
    expect(ltvBasis({ ...b, txn: "Construction", purchase: false, sales: 0, value: 450000, lot: 80000, build: 340000 }).basis).toBe(450000);
  });
});

describe("editing pricing inputs writes the 1003", () => {
  it("occupancy, property type, units, state, sales price and value", () => {
    const l = set(buy, { k: "occupancy", v: "Second home" }, { k: "propType", v: "Condo" }, { k: "units", v: 1 === currentFact(buy, "units") ? 2 : 1 },
      { k: "state", v: "WI" }, { k: "sales", v: 300000 }, { k: "value", v: 310000 });
    expect(l.urla.property.occupancy).toBe("Second Home");
    expect(l.urla.l1.projectType).toBe("Condominium");
    expect(l.urla.property.state).toBe("WI");
    expect(scenarioFromLoan(l)).toMatchObject({ occupancy: "Second home", propType: "Condo", state: "WI", sales: 300000, value: 310000 });
    expect(l.activity.at(-1)!.text).toMatch(/Appraised value changed on Pricing/);
  });
  it("subordinate financing creates, changes and clears the 4b row", () => {
    let l = set(buy, { k: "subFin", v: 25000 });
    expect(urlaNumbers(l).J).toBe(25000);
    l = set(l, { k: "subFin", v: 0 });
    expect(l.urla.newMortgagesDna).toBe(true);
    expect(urlaNumbers(l).J).toBe(0);
  });
  it("first-time homebuyer sets declaration A1", () => {
    const yes = set(buy, { k: "fthb", v: !currentFact(buy, "fthb") });
    expect(scenarioFromLoan(yes).fthb).toBe(!currentFact(buy, "fthb"));
    expect(runAction(refi, { type: "setPricingFact", fact: { k: "fthb", v: true } }, ctx).ok).toBe(false);
  });
  it("purpose: rate/term to cash-out is fine; purchase to refinance only before disclosure", () => {
    expect(scenarioFromLoan(set(refi, { k: "purpose", v: refi.urla.l1.refiType === "Cash Out" ? "Rate/term refinance" : "Cash-out refinance" })).purpose).not.toBe(scenarioFromLoan(refi).purpose);
    const afterLE = loans.find((l) => open(l) && l.purpose === "Purchase" && l.stage >= 2)!;
    expect(runAction(afterLE, { type: "setPricingFact", fact: { k: "purpose", v: "Rate/term refinance" } }, ctx).ok).toBe(false);
    const r = set(buy, { k: "purpose", v: "Rate/term refinance" });
    expect(r.purpose).toBe("Refinance");
  });
  it("blocked when the loan is locked", () => {
    const locked = loans.find((l) => isLocked(l, ctx) && l.stage < 8 && !l.side);
    if (locked) expect(runAction(locked, { type: "setPricingFact", fact: { k: "value", v: 999000 } }, ctx).ok).toBe(false);
  });
});

describe("renovation and construction loans", () => {
  it("renovation: LTV uses the lower of as-completed value and price plus renovation, on screen and on the 1003", () => {
    const l = set(buy, { k: "txn", v: "Renovation" }, { k: "sales", v: 300000 }, { k: "reno", v: 60000 }, { k: "value", v: 400000 });
    expect(l.urla.l1.renovation).toBe(true);
    expect(l.urla.l4.improvements).toBe("60000");
    expect(ratios(scenarioFromLoan(l)).basis).toBe(360000);
    expect(urlaNumbers(l).ltvBasis).toBe(360000);
    expect(urlaNumbers(l).ltv).toBeCloseTo(l.amount / 360000, 6);
  });
  it("renovation: Conventional caps renovation at 75%; Jumbo and Non-QM aren't offered; renovation adjuster applies", () => {
    const l = set(buy, { k: "txn", v: "Renovation" }, { k: "sales", v: 100000 }, { k: "reno", v: 320000 }, { k: "value", v: 450000 });
    const s = scenarioFromLoan(l);
    expect(eligibility(cfg, s, productById("C30")!).reasons.join(" ")).toMatch(/75% limit/);
    expect(eligibility(cfg, s, productById("J30")!).reasons.join(" ")).toMatch(/isn't offered for renovation/);
    expect(eligibility(cfg, s, productById("F30")!).notes.join(" ")).toMatch(/Standard 203\(k\)/);
    expect(adjustments(cfg, s, productById("C30")!).adj.some((a) => a.n === "Renovation loan" && a.v === cfg.tree.all.reno)).toBe(true);
  });
  it("construction: lot plus construction vs as-completed value; Conventional max 95%; no cash-out", () => {
    const l = set(buy, { k: "txn", v: "Construction" }, { k: "lot", v: 70000 }, { k: "build", v: 280000 }, { k: "value", v: 400000 });
    expect(l.urla.l1.construction).toBe(true);
    expect(l.urla.l1.constructionClosing).toBe("Single-Closing");
    expect(ratios(scenarioFromLoan(l)).basis).toBe(350000);
    const hi = run(l, { type: "setLoanAmount", amount: 340000 }); // 97.1% of 350k
    expect(eligibility(cfg, scenarioFromLoan(hi), productById("C30")!).reasons.join(" ")).toMatch(/over the 95/);
    const r = set(refi, { k: "txn", v: "Construction" });
    if (r.urla.l1.refiType !== "Cash Out") expect(runAction(r, { type: "setPricingFact", fact: { k: "purpose", v: "Cash-out refinance" } }, ctx).ok).toBe(false);
  });
  it("renovation and construction amounts need the matching transaction type", () => {
    expect(runAction(buy, { type: "setPricingFact", fact: { k: "reno", v: 10000 } }, ctx).ok).toBe(false);
    expect(runAction(buy, { type: "setPricingFact", fact: { k: "build", v: 10000 } }, ctx).ok).toBe(false);
  });
});
