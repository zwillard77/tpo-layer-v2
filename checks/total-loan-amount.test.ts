/**
 * TOTAL LOAN AMOUNT (specs/total-loan-amount.md) and the closing date (Zach, 2026-12-17).
 * Encompass calculates the total (field 2); TPO Layer reads it and never sends it. The broker's scheduled
 * closing syncs to Encompass's Estimated Closing Date (763), not the actual Closing Date (748).
 */
import { describe, expect, it } from "vitest";
import { totalLoanView } from "../lib/domain/totalLoan";
import { pendingUpdate } from "../lib/los/sync";
import { baselineOf } from "../lib/los/store";
import { FIELD_MAP } from "../lib/los/encompassFields";
import { approvedLoan, BROKER, ctx, LENDER_USER, makeSync } from "./fixtures";

const ID = "SBX-CHK001";
const fhaLoan = () => approvedLoan({ program: "FHA 30-yr fixed", amount: 300_000 });
const view = async (s: ReturnType<typeof makeSync>) => totalLoanView((await s.engine.getLoan(ID))!);

describe("total loan amount", () => {
  it("comes from Encompass and shows as such (AC1)", async () => {
    const s = makeSync({ loans: [fhaLoan()] });
    expect(s.enc.getRecord(ID)!.fields["2"]).toBe("305250");                   // 300,000 + 1.75% UFMIP, calculated by Encompass
    expect(await view(s)).toEqual({ amount: 305_250, source: "encompass", label: "From Encompass" });
  });

  it("is never sent to Encompass, in any update (AC2)", () => {
    const l = fhaLoan();
    const base = baselineOf(l, 0);
    const changed = { ...l, amount: 310_000, totalLoan: { amount: 999_999, base: 310_000 } };
    expect(pendingUpdate(changed, base)!.fields).not.toHaveProperty("2");
    expect(FIELD_MAP.find((f) => f.id === "2")).toMatchObject({ owner: "Encompass", direction: "fromEncompass" });
  });

  it("after the broker changes the base amount, Encompass recalculates and TPO Layer reads the new total right away (AC1, AC2)", async () => {
    const s = makeSync({ loans: [fhaLoan()] });
    const r = await s.engine.act(ID, { type: "setLoanAmount", amount: 320_000 }, ctx(), BROKER);
    expect(r.ok).toBe(true);
    expect(s.engine.syncState(ID)!.kind).toBe("synced");                      // the update went through without field 2
    expect(s.enc.getRecord(ID)!.fields["2"]).toBe("325600");
    expect(await view(s)).toEqual({ amount: 325_600, source: "encompass", label: "From Encompass" });
  });

  it("while the file is locked, shows TPO Layer's estimate labeled as one, then Encompass's figure once it syncs (AC3)", async () => {
    const s = makeSync({ loans: [fhaLoan()] });
    s.enc.openFile(ID, LENDER_USER);
    await s.engine.act(ID, { type: "setLoanAmount", amount: 320_000 }, ctx(), BROKER);
    expect(await view(s)).toEqual({ amount: 325_600, source: "estimate", label: "Estimated – updating from Encompass" });
    s.enc.closeFile(ID);
    s.advance(15); await s.engine.tick();
    expect(await view(s)).toMatchObject({ amount: 325_600, source: "encompass" });
  });

  it("warns when Encompass's total differs from TPO Layer's estimate (AC4)", async () => {
    const s = makeSync({ loans: [fhaLoan()] });
    s.enc.editField(ID, "2", "300000");                                         // the lender un-financed the UFMIP in Encompass
    await s.engine.pull();
    const v = await view(s);
    expect(v.amount).toBe(300_000);
    expect(v.warning).toMatch(/^Encompass's total loan amount \(\$300,000\) differs from TPO Layer's estimate \(\$305,250\) by \$5,250\./);
  });

  it("a new total from Encompass is in the activity and the audit log (AC5)", async () => {
    const s = makeSync({ loans: [fhaLoan()] });
    await s.engine.act(ID, { type: "setLoanAmount", amount: 320_000 }, ctx(), BROKER);
    const l = (await s.engine.getLoan(ID))!;
    expect(l.activity.at(-1)!.text).toBe("Encompass calculated the total loan amount: $325,600");
    expect(s.engine.audit(ID).at(-1)).toMatchObject({ source: "Encompass", action: "Encompass recalculated the total loan amount" });
    expect(s.engine.audit(ID).at(-1)!.changes).toContainEqual({ field: "Total loan amount (from Encompass)", from: "305250", to: "325600" });
  });
});

describe("closing date → Encompass Estimated Closing Date (763)", () => {
  it("the broker's scheduled closing goes to 763, never to the actual Closing Date (748)", () => {
    const l = approvedLoan();
    const up = pendingUpdate({ ...l, closing: "2026-12-22" }, baselineOf(l, 0))!;
    expect(up.fields).toEqual({ "763": "2026-12-22" });
    expect(FIELD_MAP.some((f) => f.id === "748")).toBe(false);
  });
  it("a change to the Estimated Closing Date in Encompass updates the loan's closing date", async () => {
    const s = makeSync();
    s.enc.editField(ID, "763", "2026-12-23");
    await s.engine.pull();
    expect((await s.engine.getLoan(ID))!.closing).toBe("2026-12-23");
  });
});
