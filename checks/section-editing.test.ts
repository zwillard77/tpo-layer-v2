/**
 * PRODUCT RULE 7: section-level editing inside the TPO layer.
 * A broker and a processor can work on different parts of the same loan at the same time;
 * two people can't change the same section at once.
 */
import { describe, expect, it } from "vitest";
import { sectionOfAction, urlaSectionOf } from "../lib/domain/sections";
import { BROKER, ctx, makeSync, PROCESSOR } from "./fixtures";

const ID = "SBX-CHK001";

describe("which section a change belongs to", () => {
  it("maps 1003 fields to their form section", () => {
    expect(urlaSectionOf("borrowers.0.current.zip")).toBe("s1a");
    expect(urlaSectionOf("borrowers.1.jobs.0.base")).toBe("s1b");
    expect(urlaSectionOf("assets.2.value")).toBe("s2");
    expect(urlaSectionOf("reo.0.mortgages.1.payment")).toBe("s3");
    expect(urlaSectionOf("borrowers.0.decl.A")).toBe("s5");
    expect(urlaSectionOf("l3.hoi")).toBe("l3");
  });
  it("maps other actions to their screen", () => {
    expect(sectionOfAction({ type: "uploadCondition", condId: "a", fileName: "a.pdf" })).toBe("Conditions");
    expect(sectionOfAction({ type: "setFee", id: "x", field: "amount", value: 1 })).toBe("Fees");
    expect(sectionOfAction({ type: "addUrlaRow", list: "assets" })).toBe("1003:s2");
  });
});

describe("two people on the same loan", () => {
  it("a broker on the 1003 and a processor on conditions can both save, and both changes reach Encompass", async () => {
    const s = makeSync();
    const a = await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    const b = await s.engine.act(ID, { type: "uploadCondition", condId: "a", fileName: "voe.pdf" }, ctx(), PROCESSOR);
    expect([a.ok, b.ok]).toEqual([true, true]);
    const l = (await s.engine.getLoan(ID))!;
    expect(l.urla.assets[0].value).toBe("$45,000");
    expect(l.conditions.find((c) => c.id === "a")!.status).toBe("Uploaded");
    expect(s.enc.getRecord(ID)!.urla.assets[0].value).toBe("$45,000");
    expect(s.engine.holders(ID).map((h) => `${h.by.role}: ${h.section}`).sort()).toEqual(["Broker: 1003:s2", "Processor: Conditions"]);
  });

  it("a second person can't change a section someone else is working in, and is told who has it", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    const r = await s.engine.act(ID, { type: "setUrla", path: "assets.0.institution", value: "Sample Bank" }, ctx(), PROCESSOR);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Sample Broker \(Broker\) is working in 1003 · 2\. Assets and Liabilities/);
    expect((await s.engine.getLoan(ID))!.urla.assets[0].institution).not.toBe("Sample Bank");
  });

  it("the section frees up when the holder leaves it", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.engine.release(ID, "1003:s2", BROKER);
    expect((await s.engine.act(ID, { type: "setUrla", path: "assets.0.institution", value: "Sample Bank" }, ctx(), PROCESSOR)).ok).toBe(true);
  });

  it("the section frees up after the holder has been idle for the set time (a closed laptop doesn't block everyone)", async () => {
    const s = makeSync({ settings: { idleMins: 15 } });
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.advance(14);
    expect((await s.engine.act(ID, { type: "setUrla", path: "assets.0.institution", value: "Sample Bank" }, ctx(), PROCESSOR)).ok).toBe(false);
    s.advance(1);
    expect((await s.engine.act(ID, { type: "setUrla", path: "assets.0.institution", value: "Sample Bank" }, ctx(), PROCESSOR)).ok).toBe(true);
  });

  it("the same person can keep editing their section", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    expect((await s.engine.act(ID, { type: "setUrla", path: "assets.0.institution", value: "Sample Bank" }, ctx(), BROKER)).ok).toBe(true);
  });
});
