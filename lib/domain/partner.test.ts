import { describe, expect, it } from "vitest";
import { MOCK_PARTNER, mockLoans } from "../los/mockEncompass";
import { toDate } from "./calendar";
import type { Partner } from "../los/types";
import { canDraw } from "../docs/packages";
import { feeQuoteAccess, ndSelfSendsICD, permissionSummary, permsFor, settable } from "./partner";

const loans = mockLoans(toDate("2026-12-09"));
const ws = loans.find((l) => l.channel === "Wholesale")!, nd = loans.find((l) => l.channel === "Non-Delegated")!;
const all = { "Initial disclosures": true, Redisclosure: true, "Initial CD": true, "Closing package": true };
const everything: Partner = { ...MOCK_PARTNER, perms: { Wholesale: { draws: all, feeQuotes: "Order and apply" }, "Non-Delegated": { draws: all, feeQuotes: "Order and apply" } } };

describe("partner permissions", () => {
  it("wholesale: only initial disclosures can be given to the broker; everything after is the lender", () => {
    expect(settable("Wholesale", "Initial disclosures")).toBe(true);
    for (const k of ["Redisclosure", "Initial CD", "Closing package"] as const) {
      expect(settable("Wholesale", k)).toBe(false);
      expect(canDraw(ws, everything, k, "broker")).toBe(false);   // even if switched on, the rule wins
      expect(canDraw(ws, everything, k, "uw")).toBe(true);
    }
    expect(canDraw(ws, everything, "Initial disclosures", "broker")).toBe(true);
  });
  it("non-delegated: the correspondent can be given every part of disclosures", () => {
    for (const k of ["Initial disclosures", "Redisclosure", "Initial CD", "Closing package"] as const) {
      expect(settable("Non-Delegated", k)).toBe(true);
      expect(canDraw(nd, everything, k, "broker")).toBe(true);
    }
    expect(ndSelfSendsICD(everything)).toBe(true);
    expect(ndSelfSendsICD(MOCK_PARTNER)).toBe(false);
  });
  it("SmartFees access follows the loan's channel; the lender always has full access", () => {
    const p: Partner = { ...MOCK_PARTNER, perms: { ...MOCK_PARTNER.perms, Wholesale: { ...MOCK_PARTNER.perms.Wholesale, feeQuotes: "None" } } };
    expect(feeQuoteAccess(ws, p, "broker")).toBe("None");
    expect(feeQuoteAccess(ws, p, "uw")).toBe("Order and apply");
    expect(feeQuoteAccess(nd, p, "broker")).toBe("Order and apply");
  });
  it("the outline says who does what in plain English", () => {
    const w = permissionSummary(MOCK_PARTNER, "Wholesale");
    expect(w.can.join(" ")).toMatch(/initial disclosures/);
    expect(w.lender.join(" ")).toMatch(/redisclosures, the Initial CD and the closing package/);
    expect(w.lender.join(" ")).toMatch(/only one who can apply a quote, by override/);
    const n = permissionSummary(everything, "Non-Delegated");
    expect(n.can[0]).toMatch(/initial disclosures, redisclosures, the Initial CD and the closing package/);
    expect(permsFor(everything, "Wholesale").draws.Redisclosure).toBe(false);
  });
});
