import { describe, expect, it } from "vitest";
import { toDate, type Now } from "../domain/calendar";
import { runAction } from "../domain/actions";
import type { Ctx } from "../domain/pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "../pricing/config";
import { ladder } from "../pricing/engine";
import { scenarioFromLoan } from "../pricing/scenario";
import { aprAt, bonaFide, compliance, pointsAndFees } from "./compliance";
import { hoepaPFLimit, qmPFLimit, qmSpreadLimit, thresholdsFor } from "./thresholds";

const today = toDate("2026-12-03");
const cfg = defaultConfig(today);
const ctx: Ctx = { now: { day: today, mins: 600 } as Now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing: cfg };
const loans = mockLoans(today);
const byName = (n: string) => loans.find((l) => l.borrower.includes(n))!;
const t = thresholdsFor(2026);

describe("2026 Regulation Z thresholds", () => {
  it("QM points-and-fees tiers", () => {
    expect(qmPFLimit(t, 400000).lim).toBe(12000);
    expect(qmPFLimit(t, 137958).lim).toBeCloseTo(4138.74, 2);
    expect(qmPFLimit(t, 137957).lim).toBe(4139);
    expect(qmPFLimit(t, 50000).lim).toBe(2500);
    expect(qmPFLimit(t, 20000).lim).toBe(1380);
    expect(qmPFLimit(t, 15000).lim).toBe(1200);
  });
  it("HOEPA trigger and QM spread limits", () => {
    expect(hoepaPFLimit(t, 400000).lim).toBe(20000);
    expect(hoepaPFLimit(t, 20000).lim).toBe(1380);
    expect(qmSpreadLimit(t, 400000)).toBe(2.25);
    expect(qmSpreadLimit(t, 100000)).toBe(3.5);
    expect(qmSpreadLimit(t, 60000)).toBe(6.5);
  });
  it("a later year falls back to the latest published table", () => expect(thresholdsFor(2027).year).toBe(2026));
});

describe("points and fees across the rate sheet", () => {
  const l = byName("Luis Ortega");
  const rows = ladder(cfg, scenarioFromLoan(l), l.productId).rows;
  const tests = rows.map((q) => ({ r: q.rate, pf: pointsAndFees(l, cfg, q.rate, 2026) }));
  it("passes at and above par, fails at deep discount rates", () => {
    const par = rows.find((q) => q.final >= 100)!.rate;
    expect(tests.find((x) => x.r === par)!.pf.passQM).toBe(true);
    expect(tests[0].pf.passQM).toBe(false);
  });
  it("counts lender fees and lender-paid comp, and excludes third-party, government and prepaid charges", () => {
    const pf = tests.find((x) => x.pf.pts === 0)!.pf;
    expect(pf.items.map((i) => i.n)).toEqual(["Underwriting fee", "Processing fee", expect.stringMatching(/^Lender-paid broker compensation/)]);
    expect(pf.excl.map((i) => i.n)).toEqual(expect.arrayContaining(["Appraisal fee", "Recording fee: mortgage", "Prepaid interest (15 days)"]));
  });
  it("excludes up to the bona fide cap only below the starting adjusted rate", () => {
    const b = bonaFide(l, cfg);
    const below = tests.find((x) => x.r < b.par! && x.pf.pts > 0)!.pf;
    expect(below.bf).toBeCloseTo(Math.min(below.pts, b.cap), 6);
    expect(tests.find((x) => x.r >= b.par!)!.pf.bf).toBe(0);
  });
  it("an affiliate title company's fees count", () => {
    const fee = l.fees.find((f) => f.name === "Title: settlement fee")!;
    const r = runAction(l, { type: "setFee", id: fee.id, field: "affiliate", value: true }, ctx);
    if (!r.ok) throw new Error(r.error);
    expect(pointsAndFees(r.loan, cfg, r.loan.rate, 2026).items.some((i) => i.n === "Title: settlement fee")).toBe(true);
  });
  it("the sample loan with a 1% origination fee fails at every rate", () => {
    const e = byName("Ethan Brooks");
    expect(ladder(cfg, scenarioFromLoan(e), e.productId).rows.every((q) => !pointsAndFees(e, cfg, q.rate, 2026).passQM)).toBe(true);
    expect(compliance(e, cfg, e.rate, 2026).qm).toBe("Non-QM");
  });
});

describe("APR, QM status, HPML and HOEPA", () => {
  const l = byName("Luis Ortega");
  it("APR is above the note rate when there are finance charges", () => {
    const apr = aprAt(l, cfg, l.rate);
    expect(apr).toBeGreaterThan(l.rate); expect(apr).toBeLessThan(l.rate + 1); // includes monthly MI at 89.8% LTV
  });
  it("status follows the APR-APOR spread", () => {
    const par = ladder(cfg, scenarioFromLoan(l), l.productId).par!.rate;
    expect(compliance(l, cfg, par, 2026).qm).toBe("QM Safe Harbor");
    const apr = aprAt(l, cfg, par);
    const x = compliance(l, { ...cfg, apor: { ...cfg.apor, y30: apr - 1.8 } }, par, 2026);
    expect(x.hpml).toBe(true); expect(x.qm).toBe("QM Rebuttable Presumption");
    expect(compliance(l, { ...cfg, apor: { ...cfg.apor, y30: apr - 2.3 } }, par, 2026).qm).toBe("Non-QM");
    expect(compliance(l, { ...cfg, apor: { ...cfg.apor, y30: apr - 7 } }, par, 2026).hoepa).toBe(true);
  });
  it("investment properties are exempt from ability to repay", () => {
    const inv = { ...l, urla: { ...l.urla, property: { ...l.urla.property, occupancy: "Investment Property" } } };
    expect(compliance(inv, cfg, l.rate, 2026).qm).toBe("Exempt");
  });
});
