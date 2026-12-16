import { describe, expect, it } from "vitest";
import { toDate, type Now } from "../domain/calendar";
import { runAction, type LoanAction } from "../domain/actions";
import type { Ctx } from "../domain/pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "../pricing/config";
import { disclosed, tolerance, writtenList } from "../domain/fees";
import type { Loan } from "../los/types";
import { TITLE_DIRECTORY, diffQuote, overrideAlerts, quoteBlocker, smartFeesSandbox, withQuote } from "./smartfees";
import type { FeeQuoteAccess } from "../los/types";

const today = toDate("2026-12-09");
const ctx: Ctx = { now: { day: today, mins: 600 } as Now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing: defaultConfig(today) };
const loans = mockLoans(today);
const list = writtenList(MOCK_SETTINGS.approvedTitleCompanies);
const run = (l: Loan, a: LoanAction) => { const r = runAction(l, a, ctx); if (!r.ok) throw new Error(r.error); return r.loan; };
const open = (l: Loan) => l.stage < 10;
const purchaseNew = loans.find((l) => open(l) && l.purpose === "Purchase" && !disclosed(l))!;
const refiNew = loans.find((l) => open(l) && l.purpose !== "Purchase")!;
const afterLE = loans.find((l) => open(l) && disclosed(l))!;
const full = { kind: "Full" as const, titleProvider: TITLE_DIRECTORY[0], owners: false };
const AT = "2026-12-09T10:00:00";

describe("SmartFees sandbox quote", () => {
  it("is the same every time for the same loan and county", () => {
    const a = smartFeesSandbox.quote(purchaseNew, full, AT, "Broker"), b = smartFeesSandbox.quote(purchaseNew, full, AT, "Broker");
    expect(a).toEqual(b);
  });
  it("purchase: title, settlement, recording for deed and mortgage, seller-paid transfer taxes where the state has them", () => {
    const q = smartFeesSandbox.quote(purchaseNew, full, AT, "Broker"), names = q.lines.map((x) => x.name);
    for (const n of ["Title: lender's title policy", "Title: settlement fee", "Recording fee: mortgage", "Recording fee: deed"]) expect(names).toContain(n);
    for (const t of q.lines.filter((x) => x.name.startsWith("Transfer tax"))) expect(t.paidBy).toBe("Seller");
    expect(names).not.toContain("Recording fee: release");
  });
  it("refinance: release recording, no deed or transfer tax, lower title rate", () => {
    const q = smartFeesSandbox.quote(refiNew, full, AT, "Broker"), names = q.lines.map((x) => x.name);
    expect(names).toContain("Recording fee: release");
    expect(names.some((n) => n.startsWith("Transfer tax") || n === "Recording fee: deed")).toBe(false);
  });
  it("owner's policy only when asked, on a purchase", () => {
    expect(smartFeesSandbox.quote(purchaseNew, { ...full, owners: true }, AT, "Broker").lines.some((x) => x.name.startsWith("Title: owner's"))).toBe(true);
    expect(smartFeesSandbox.quote(purchaseNew, full, AT, "Broker").lines.some((x) => x.name.startsWith("Title: owner's"))).toBe(false);
  });
  it("pre-qual: no providers on title lines and not guaranteed; full: provider on every title line and guaranteed", () => {
    const p = smartFeesSandbox.quote(purchaseNew, { kind: "Pre-qual", owners: false }, AT, "Broker");
    expect(p.guaranteed).toBe(false);
    expect(p.lines.filter((x) => x.cat === "title").every((x) => x.provider === "")).toBe(true);
    const f = smartFeesSandbox.quote(purchaseNew, full, AT, "Broker");
    expect(f.guaranteed).toBe(true);
    expect(f.lines.filter((x) => x.cat === "title").every((x) => x.provider === TITLE_DIRECTORY[0])).toBe(true);
  });
  it("can't order without a state, county or value, or a full quote without a provider", () => {
    const noCounty = { ...purchaseNew, urla: { ...purchaseNew.urla, property: { ...purchaseNew.urla.property, county: "" } } };
    expect(quoteBlocker(noCounty, full)).toMatch(/county/);
    expect(quoteBlocker(purchaseNew, { kind: "Full", owners: false })).toMatch(/provider/);
    expect(quoteBlocker(purchaseNew, full)).toBe("");
  });
});

describe("ordering and applying a quote", () => {
  it("ordering adds a quote to the loan without touching fees", () => {
    const l = run(purchaseNew, { type: "orderFeeQuote", ...full });
    expect(l.feeQuotes).toHaveLength(1);
    expect(l.fees).toEqual(purchaseNew.fees);
  });
  it("before disclosure: applied fees update the amount and the estimate together, new lines get added", () => {
    let l = run(purchaseNew, { type: "orderFeeQuote", ...full });
    const q = l.feeQuotes![0], names = q.lines.map((x) => x.name);
    l = run(l, { type: "applyFeeQuote", quoteId: q.id, names });
    for (const line of q.lines) {
      const f = l.fees.find((x) => x.name === line.name)!;
      expect(f.amount).toBe(line.amount);
      expect(f.le).toBe(line.amount);
    }
    expect(l.feeQuotes![0].applied?.names).toEqual(names);
    expect(diffQuote(l, q).every((d) => d.kind === "same")).toBe(true);
  });
  it("only the lines picked are applied", () => {
    let l = run(purchaseNew, { type: "orderFeeQuote", ...full });
    const q = l.feeQuotes![0];
    l = run(l, { type: "applyFeeQuote", quoteId: q.id, names: ["Title: settlement fee"] });
    const untouched = purchaseNew.fees.find((f) => f.name === "Title: lender's title policy");
    if (untouched) expect(l.fees.find((f) => f.id === untouched.id)!.amount).toBe(untouched.amount);
  });
  it("after the Loan Estimate: disclosed amounts don't move, and tolerance reflects the change", () => {
    let l = run(afterLE, { type: "orderFeeQuote", ...full });
    const q = l.feeQuotes![0], names = q.lines.map((x) => x.name);
    const preview = tolerance({ ...l, fees: withQuote(l, q, names, "p") }, list).total;
    expect(runAction(l, { type: "applyFeeQuote", quoteId: q.id, names }, ctx).ok).toBe(false); // locked after the LE
    expect(runAction(l, { type: "applyFeeQuote", quoteId: q.id, names, override: { reason: "" }, as: "uw" }, ctx).ok).toBe(false); // needs a reason
    l = run(l, { type: "applyFeeQuote", quoteId: q.id, names, override: { reason: "Title company changed" }, as: "uw" });
    for (const f of afterLE.fees) expect(l.fees.find((x) => x.id === f.id)!.le).toBe(f.le);
    for (const f of l.fees.filter((x) => !afterLE.fees.some((o) => o.id === x.id))) expect(f.le).toBeNull();
    expect(tolerance(l, list).total).toBeCloseTo(preview, 2);
  });
  it("only the newest quote can be applied, and only lines that are on it", () => {
    let l = run(purchaseNew, { type: "orderFeeQuote", ...full });
    const old = l.feeQuotes![0].id;
    l = run(l, { type: "orderFeeQuote", kind: "Pre-qual", owners: false });
    expect(runAction(l, { type: "applyFeeQuote", quoteId: old, names: ["Title: settlement fee"] }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "applyFeeQuote", quoteId: l.feeQuotes![1].id, names: ["Not a fee"] }, ctx).ok).toBe(false);
  });
});

describe("override after the Loan Estimate", () => {
  it("records what changed, logs it, and warns until a redisclosure is started", () => {
    let l = run(afterLE, { type: "orderFeeQuote", ...full });
    const q = l.feeQuotes![0], name = "Title: settlement fee", was = afterLE.fees.find((f) => f.name === name)?.amount ?? null;
    l = run(l, { type: "applyFeeQuote", quoteId: q.id, names: [name], override: { reason: "Title company changed" }, as: "uw" });
    const o = l.feeQuotes![0].applied!.override!;
    expect(o.changes).toEqual([{ name, from: was, to: q.lines.find((x) => x.name === name)!.amount }]);
    expect(l.activity.at(-1)!.text).toMatch(/OVERRIDE/);
    const alerts = overrideAlerts(l);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].redisclosure).toBeUndefined();
  });
  it("only the lender can override; the broker can't even with full quote access", () => {
    const l = run(afterLE, { type: "orderFeeQuote", ...full });
    const a = { type: "applyFeeQuote" as const, quoteId: l.feeQuotes![0].id, names: ["Title: settlement fee"], override: { reason: "Title company changed" } };
    expect(runAction(l, { ...a, as: "broker" }, ctx).ok).toBe(false);
    expect(runAction(l, { ...a, as: "uw" }, ctx).ok).toBe(true);
  });
  it("the warning stays while a redisclosure is only drawn, and clears once one is sent", () => {
    let l = run(afterLE, { type: "orderFeeQuote", ...full });
    l = run(l, { type: "applyFeeQuote", quoteId: l.feeQuotes![0].id, names: ["Title: settlement fee"], override: { reason: "Title company changed" }, as: "uw" });
    const at = l.feeQuotes![0].applied!.at;
    const pkg = { id: "DM-T", kind: "Redisclosure" as const, status: "Drawn" as const, drawnAt: at, docs: [], signers: [], audit: [] };
    expect(overrideAlerts({ ...l, packages: [...l.packages, pkg] })[0].redisclosure?.status).toBe("Drawn");
    expect(overrideAlerts({ ...l, packages: [...l.packages, { ...pkg, status: "Sent" as const, sentAt: at }] })).toHaveLength(0);
  });
  it("no override before the Loan Estimate (not needed)", () => {
    const l = run(purchaseNew, { type: "orderFeeQuote", ...full });
    expect(runAction(l, { type: "applyFeeQuote", quoteId: l.feeQuotes![0].id, names: ["Title: settlement fee"], override: { reason: "Testing it" } }, ctx).ok).toBe(false);
  });
});

describe("partner permissions for SmartFees", () => {
  const withAccess = (v: FeeQuoteAccess, ch = purchaseNew.channel): Ctx => ({ ...ctx, partner: { ...MOCK_PARTNER, perms: { ...MOCK_PARTNER.perms, [ch]: { ...MOCK_PARTNER.perms[ch], feeQuotes: v } } } });
  it("no access: the broker can't order; the lender can", () => {
    const c = withAccess("None");
    expect(runAction(purchaseNew, { type: "orderFeeQuote", ...full, as: "broker" }, c).ok).toBe(false);
    expect(runAction(purchaseNew, { type: "orderFeeQuote", ...full, as: "uw" }, c).ok).toBe(true);
  });
  it("order only: the broker can order but not apply", () => {
    const c = withAccess("Order"), r = runAction(purchaseNew, { type: "orderFeeQuote", ...full, as: "broker" }, c);
    expect(r.ok).toBe(true);
    const l = r.ok ? r.loan : purchaseNew;
    expect(runAction(l, { type: "applyFeeQuote", quoteId: l.feeQuotes![0].id, names: ["Title: settlement fee"], as: "broker" }, c).ok).toBe(false);
    expect(runAction(l, { type: "applyFeeQuote", quoteId: l.feeQuotes![0].id, names: ["Title: settlement fee"], as: "uw" }, c).ok).toBe(true);
  });
});
