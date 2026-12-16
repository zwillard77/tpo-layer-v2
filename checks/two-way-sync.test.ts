/**
 * PRODUCT RULE 3: two-way sync, with the TPO layer as the system of record.
 * A change made in (mock) Encompass shows up in the TPO pipeline; a change made in the TPO layer reaches (mock) Encompass.
 * Runs entirely against the in-memory mock; nothing here can reach a real Encompass.
 */
import { describe, expect, it } from "vitest";
import { openConds } from "../lib/domain/pipeline";
import { S, STAGES } from "../lib/domain/stages";
import { createMockEncompassService } from "../lib/los/mockEncompassService";
import { approvedLoan, BROKER, ctx, makeSync, TODAY } from "./fixtures";

const ID = "SBX-CHK001";
const row = async (s: ReturnType<typeof makeSync>) => (await s.engine.listLoans()).find((l) => l.id === ID)!;

describe("Encompass → TPO layer", () => {
  it("a loan amount changed in Encompass shows in the TPO pipeline after a sync, and not before", async () => {
    const s = makeSync();
    s.enc.editField(ID, "1109", "325000");
    expect((await row(s)).amount).toBe(300000);
    expect(await s.engine.pull()).toEqual([ID]);
    const l = await row(s);
    expect(l.amount).toBe(325000);
    expect(l.activity.at(-1)!.text).toMatch(/Updated from Encompass: Loan amount/);
  });

  it("a milestone moved in Encompass moves the loan's stage in the pipeline", async () => {
    const s = makeSync();
    s.enc.editField(ID, "Log.MS.CurrentMilestone", STAGES[S.CTC].name);
    await s.engine.pull();
    const l = await row(s);
    expect(l.stage).toBe(S.CTC);
    expect(l.stageEntered[S.CTC]).toBe(TODAY);
  });

  it("an underwriter clearing a condition in Encompass reduces the open conditions in the pipeline", async () => {
    const s = makeSync();
    const before = openConds(await row(s)).length;
    s.enc.setConditionStatus(ID, "a", "Cleared");
    await s.engine.pull();
    expect(openConds(await row(s)).length).toBe(before - 1);
  });

  it("an underwriter rejecting a condition puts it back on the partner, with the reason", async () => {
    const s = makeSync();
    s.enc.setConditionStatus(ID, "a", "Rejected", "Need all pages");
    await s.engine.pull();
    expect((await row(s)).conditions.find((c) => c.id === "a")).toMatchObject({ status: "Rejected", reason: "Need all pages" });
  });

  it("a 1003 field changed in Encompass shows on the TPO 1003", async () => {
    const s = makeSync();
    s.enc.editUrla(ID, "borrowers.0.current.zip", "60601");
    await s.engine.pull();
    expect((await row(s)).urla.borrowers[0].current.zip).toBe("60601");
  });

  it("a pull never wipes out a partner's upload that is waiting to be submitted", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "uploadCondition", condId: "a", fileName: "a.pdf" }, ctx(), BROKER);
    s.enc.editField(ID, "3", "6.375");
    await s.engine.pull();
    const l = await row(s);
    expect(l.rate).toBe(6.375);
    expect(l.conditions.find((c) => c.id === "a")!.status).toBe("Uploaded");
  });
});

describe("TPO layer → Encompass", () => {
  it("uploading alone sends nothing to Encompass's conditions; Submit sends the condition and the new loan status", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "uploadCondition", condId: "a", fileName: "voe.pdf" }, ctx(), BROKER);
    expect(s.enc.getRecord(ID)!.conditions.find((c) => c.id === "a")!.status).toBe("Outstanding");
    await s.engine.act(ID, { type: "submitConditions" }, ctx(), BROKER);
    expect(s.enc.getRecord(ID)!.conditions.find((c) => c.id === "a")).toMatchObject({ status: "Submitted", docs: ["voe.pdf"] });
    expect(s.enc.getRecord(ID)!.fields["Log.MS.CurrentMilestone"]).toBe(STAGES[S.CSU].name);
    expect(s.engine.syncState(ID)!.kind).toBe("synced");
  });

  it("a 1003 edit in the TPO layer reaches Encompass", async () => {
    const s = makeSync();
    const r = await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.cellPhone", value: "(555) 010-0199" }, ctx(), BROKER);
    expect(r.ok).toBe(true);
    expect(s.enc.getRecord(ID)!.urla.borrowers[0].cellPhone).toBe("(555) 010-0199");
  });

  it("a refused action changes nothing anywhere", async () => {
    const s = makeSync();
    const v = s.enc.version();
    expect((await s.engine.act(ID, { type: "submitConditions" }, ctx(), BROKER)).ok).toBe(false);
    expect(s.enc.version()).toBe(v);
    expect(s.engine.syncState(ID)!.kind).toBe("synced");
  });

  it("the TPO layer's own changes don't bounce back as Encompass changes", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "uploadCondition", condId: "a", fileName: "a.pdf" }, ctx(), BROKER);
    await s.engine.act(ID, { type: "submitConditions" }, ctx(), BROKER);
    expect(await s.engine.pull()).toEqual([]);
    expect((await row(s)).activity.some((x) => /Updated from Encompass/.test(x.text))).toBe(false);
  });
});

describe("the TPO layer is the system of record", () => {
  it("a change is kept in the TPO layer even while Encompass is down, and reaches Encompass once it's back", async () => {
    const s = makeSync();
    s.enc.setOffline(true);
    const r = await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.cellPhone", value: "(555) 010-0142" }, ctx(), BROKER);
    expect(r.ok).toBe(true);
    expect((await row(s)).urla.borrowers[0].cellPhone).toBe("(555) 010-0142");
    expect(s.engine.syncState(ID)!.kind).toBe("encompass-down");
    s.enc.setOffline(false);
    s.advance(2);
    await s.engine.tick();
    expect(s.engine.syncState(ID)!.kind).toBe("synced");
    expect(s.enc.getRecord(ID)!.urla.borrowers[0].cellPhone).toBe("(555) 010-0142");
  });

  it("when both sides change a field the lender owns (loan status), Encompass's value wins and the conflict is logged", async () => {
    const s = makeSync();
    s.enc.setOffline(true);
    await s.engine.act(ID, { type: "uploadCondition", condId: "a", fileName: "a.pdf" }, ctx(), BROKER);
    await s.engine.act(ID, { type: "submitConditions" }, ctx(), BROKER);                  // TPO: Conditions Submitted (not sent yet)
    s.enc.setOffline(false);
    s.enc.editField(ID, "Log.MS.CurrentMilestone", STAGES[S.CTC].name);                     // Encompass: Clear to Close
    await s.engine.pull();
    expect((await row(s)).stage).toBe(S.CTC);
    expect(s.store.conflicts()).toEqual([expect.objectContaining({ loanId: ID, field: "Loan status", kept: "Encompass" })]);
  });

  it("when both sides change a field the TPO layer owns (a 1003 value), the TPO value wins and is sent back to Encompass", async () => {
    const s = makeSync();
    s.enc.setOffline(true);
    await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    s.enc.setOffline(false);
    s.enc.editUrla(ID, "borrowers.0.current.zip", "60601");
    await s.engine.pull();
    expect((await row(s)).urla.borrowers[0].current.zip).toBe("60614");
    expect(s.enc.getRecord(ID)!.urla.borrowers[0].current.zip).toBe("60614");
    expect(s.store.conflicts()[0]).toMatchObject({ field: "1003 borrowers.0.current.zip", kept: "TPO layer" });
  });
});

describe("the mock is safe and separate", () => {
  it("only accepts synthetic SBX- loans", () => {
    expect(() => createMockEncompassService([approvedLoan({ id: "1234567" })])).toThrow(/SBX-/);
  });
  it("hands out copies, so editing a copy doesn't change Encompass", () => {
    const s = makeSync();
    const r = s.enc.getRecord(ID)!;
    r.fields["1109"] = "1";
    expect(s.enc.getRecord(ID)!.fields["1109"]).toBe("300000");
  });
});
