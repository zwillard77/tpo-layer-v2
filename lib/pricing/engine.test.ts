import { describe, expect, it } from "vitest";
import { defaultConfig, exportCsv, importCsv, publishSheet, setPrice } from "./config";
import { adjustments, basePrice, compPoints, eligibility, isHighBalance, ladder, quote, search, type Scenario } from "./engine";
import { productById } from "./products";

const today = new Date(2026, 11, 3);
const c = defaultConfig(today);
const base: Scenario = {
  channel: "Wholesale", purpose: "Purchase", occupancy: "Primary residence", propType: "Single family", units: 1,
  amount: 400000, value: 500000, sales: 500000, subFin: 0, fico: 745, dti: 0.38, state: "IL",
  fhaAreaLimit: 0, areaLimit: 0, fthb: false, ami100: false, escrowWaived: false, vaEligible: false, usdaEligible: false, lockDays: 30, comp: "LPC",
};
const s = (o: Partial<Scenario>): Scenario => ({ ...base, ...o });
const C30 = productById("C30")!, C15 = productById("C15")!;
const llpa = (sc: Scenario, p = C30) => adjustments(c, sc, p).adj.filter((a) => a.src.startsWith("Fannie"));

describe("Fannie Mae LLPAs (09.09.2026 matrix)", () => {
  it("purchase 740–759 at 75.01–80% LTV costs 0.875", () => expect(llpa(base).map((a) => a.v)).toEqual([-0.875]));
  it("760–779 at 70.01–75% costs 0.250 (published cell)", () => expect(llpa(s({ fico: 765, amount: 375000 }))[0].v).toBe(-0.25));
  it("limited cash-out ≤639 at 75.01–80% costs 3.500", () => expect(llpa(s({ purpose: "Rate/term refinance", fico: 630, sales: 0 }))[0].v).toBe(-3.5));
  it("cash-out 660–679 at 70.01–75% costs 4.000", () => expect(llpa(s({ purpose: "Cash-out refinance", fico: 670, amount: 375000, sales: 0 }))[0].v).toBe(-4));
  it("15-year purchase loans skip the score/LTV grid", () => expect(llpa(base, C15)).toEqual([]));
  it("adds attribute LLPAs: condo, investment, 2-4 units, subordinate financing", () => {
    const n = llpa(s({ propType: "Condo", occupancy: "Investment property", units: 2, subFin: 20000 })).map((a) => a.n.split(",")[0]);
    expect(n).toEqual(expect.arrayContaining(["Investment property", "Condo", "Two- to four-unit property", "Subordinate financing"]));
  });
  it("waives LLPAs for a first-time homebuyer at or under 100% AMI", () => {
    const a = llpa(s({ fthb: true, ami100: true }));
    expect(a).toHaveLength(1); expect(a[0].v).toBe(0); expect(a[0].n).toMatch(/waived/);
  });
});

describe("eligibility", () => {
  it("a clean conventional purchase is eligible", () => expect(eligibility(c, base, C30).ok).toBe(true));
  it("97% LTV purchase needs a first-time homebuyer", () => {
    const sc = s({ amount: 485000 });
    expect(eligibility(c, sc, C30).ok).toBe(false);
    expect(eligibility(c, { ...sc, fthb: true }, C30).ok).toBe(true);
  });
  it("over the 2027 conforming limit points to Jumbo; Jumbo refuses conforming amounts", () => {
    const big = s({ amount: 900000, value: 1200000, sales: 1200000 });
    expect(eligibility(c, big, C30).reasons.join()).toMatch(/conforming limit of \$855,400/);
    expect(eligibility(c, big, productById("J30")!).ok).toBe(true);
    expect(eligibility(c, base, productById("J30")!).reasons.join()).toMatch(/Price it as Conventional/);
  });
  it("high-cost area allows high balance with its LLPA", () => {
    const hb = s({ amount: 900000, value: 1200000, sales: 1200000, areaLimit: 1283100 });
    expect(isHighBalance(c, hb)).toBe(true);
    expect(eligibility(c, hb, C30).ok).toBe(true);
    expect(llpa(hb).some((a) => /High-balance/.test(a.n))).toBe(true);
  });
  it("FHA uses the 2026 floor limit; VA needs eligibility; government loans can't waive escrows", () => {
    expect(eligibility(c, s({ amount: 560000, value: 600000, sales: 600000 }), productById("F30")!).reasons.join()).toMatch(/FHA limit of \$541,287/);
    expect(eligibility(c, base, productById("V30")!).reasons.join()).toMatch(/VA eligibility/);
    expect(eligibility(c, s({ escrowWaived: true, vaEligible: true }), productById("V30")!).reasons.join()).toMatch(/can't be waived/);
  });
  it("overlays and product switches apply", () => {
    const c2 = { ...c, tree: { ...c.tree, "prod:C30": { minFico: 760 }, "prod:C20": { offered: { Wholesale: false } } } };
    expect(eligibility(c2, base, C30).reasons.join()).toMatch(/under the 760 minimum/);
    expect(eligibility(c2, base, productById("C20")!).reasons.join()).toMatch(/Not offered to wholesale/);
  });
});

describe("price build-up", () => {
  it("final = base + adjustments, capped, minus lender-paid comp", () => {
    const q = quote(c, base, "C30", 6.5);
    expect(q.net).toBeCloseTo(q.base + q.sum, 6);
    expect(q.comp).toBe(2);
    expect(q.final).toBeCloseTo(Math.min(q.net, 104.5) - 2, 6);
  });
  it("comp is capped at $25,000 and is zero when borrower-paid or non-delegated", () => {
    expect(compPoints(c, s({ amount: 1500000 }), "C30")).toBeCloseTo(1.667, 3);
    expect(compPoints(c, s({ comp: "BPC" }), "C30")).toBe(0);
    expect(compPoints(c, s({ channel: "Non-Delegated" }), "C30")).toBe(0);
  });
  it("a market move shifts every base price", () => {
    const moved = publishSheet(c, -0.25, "Bond selloff", new Date(2026, 11, 3, 11));
    expect(basePrice(moved, "C30", 6)).toBeCloseTo(basePrice(c, "C30", 6) - 0.25, 6);
    expect(moved.sheet.id).toBe("RS-20261203-2");
    expect(moved.sheet.history[0].id).toBe(c.sheet.id);
  });
  it("the ladder stops at the cap and par is the first rate at or above 100", () => {
    const L = ladder(c, base, "C30");
    expect(L.rows.filter((q) => q.capped)).toHaveLength(1);
    expect(L.par!.final).toBeGreaterThanOrEqual(100);
    const i = L.rows.indexOf(L.par!);
    if (i > 0) expect(L.rows[i - 1].final).toBeLessThan(100);
  });
  it("search ranks eligible products first", () => {
    const r = search(c, base);
    expect(r[0].ok).toBe(true);
    expect(r.findIndex((x) => !x.ok)).toBeGreaterThan(r.findLastIndex((x) => x.ok));
  });
});

describe("rate sheet edits", () => {
  it("setting one price and a CSV round trip", () => {
    const edited = setPrice(c, "C30", 6, 101.234);
    expect(basePrice(edited, "C30", 6)).toBe(101.234);
    const back = importCsv(c, exportCsv(edited));
    expect(back.bad).toEqual([]);
    expect(basePrice(back.config, "C30", 6)).toBe(101.234);
    expect(importCsv(c, "product_id,product_name,rate,price_30day\nZZZ,x,6,100\nC30,x,6,200").bad).toEqual([2, 3]);
  });
});
