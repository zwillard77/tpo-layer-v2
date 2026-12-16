/**
 * RELIABILITY RULE: an audit log of every change to every loan (who, what, when).
 */
import { describe, expect, it } from "vitest";
import { BROKER, ctx, LENDER_USER, makeSync, PROCESSOR } from "./fixtures";

const ID = "SBX-CHK001";

describe("audit log", () => {
  it("records a TPO-layer change: who, what, when, and the field before and after", async () => {
    const s = makeSync();
    const before = (await s.engine.getLoan(ID))!.urla.borrowers[0].cellPhone;
    await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.cellPhone", value: "(555) 010-0123" }, ctx(), BROKER);
    const [e] = s.engine.audit(ID);
    expect(e).toMatchObject({ loanId: ID, at: s.now(), source: "TPO layer", action: "Edited the 1003", section: "1003:s1a",
      who: { name: "Sample Broker", role: "Broker", id: BROKER.id } });
    expect(e.changes).toContainEqual({ field: expect.stringMatching(/Cell phone/), from: before, to: "(555) 010-0123" });
  });

  it("records every change, in order, from every person", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.advance(1);
    await s.engine.act(ID, { type: "uploadCondition", condId: "a", fileName: "voe.pdf" }, ctx(), PROCESSOR);
    s.advance(1);
    await s.engine.act(ID, { type: "submitConditions" }, ctx(), PROCESSOR);
    const log = s.engine.audit(ID);
    expect(log.map((e) => [e.who.role, e.action])).toEqual([
      ["Broker", "Edited the 1003"], ["Processor", "Uploaded a document to a condition"], ["Processor", "Submitted conditions to underwriting"]]);
    expect(log[0].at).toBeLessThan(log[2].at);
    expect(log[2].changes).toContainEqual({ field: "Loan status", from: "Approved with Conditions", to: "Conditions Submitted" });
  });

  it("records changes that arrive from Encompass, with the lender user's name when Encompass gives it", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER);
    s.enc.setConditionStatus(ID, "a", "Cleared");
    s.enc.closeFile(ID);
    await s.engine.pull();
    const [e] = s.engine.audit(ID);
    expect(e).toMatchObject({ source: "Encompass", who: { name: "Sample Lender Processor", role: "Lender (in Encompass)" } });
    expect(e.changes).toContainEqual({ field: 'Condition "Condition a": status', from: "Outstanding", to: "Cleared" });
  });

  it("records changes kept while Encompass was locked (the change happened, even before it synced)", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER);
    await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    expect(s.engine.audit(ID)).toHaveLength(1);
  });

  it("refused actions change nothing, so they add nothing", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "submitConditions" }, ctx(), BROKER);
    expect(s.engine.audit(ID)).toEqual([]);
  });

  it("entries can't be changed after they are written", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    const copy = s.engine.audit(ID)[0];
    copy.who.name = "Someone else";
    expect(s.engine.audit(ID)[0].who.name).toBe("Sample Broker");
    expect("deleteAudit" in s.store || "updateAudit" in s.store).toBe(false);
  });

  it("never stores more than the last 4 digits of an SSN or account number", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.ssnLast4", value: "4417" }, ctx(), BROKER);
    for (const c of s.engine.audit(ID).flatMap((e) => e.changes)) {
      expect(c.from.replace(/\D/g, "").length <= 4 || !/ssn|account/i.test(c.field)).toBe(true);
    }
  });
});
