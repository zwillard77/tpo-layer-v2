/**
 * PRODUCT RULE 8: when an underwriter has the file open (claimed) in Encompass, the file is completely locked in the
 * TPO layer: no change of any kind is accepted. Changes are refused, not queued. It opens back up only once the
 * underwriter has exited the file AND a new condition sheet has been issued. Other Encompass users' locks
 * only make changes wait (rule 6). Chat and condition messages are conversation, not changes, and stay open
 * (Zach, 2026-12-16; proved in checks/loan-chat.test.ts).
 */
import { describe, expect, it } from "vitest";
import type { LoanAction } from "../lib/domain/actions";
import { BROKER, ctx, LENDER_USER, makeSync, PROCESSOR, UNDERWRITER } from "./fixtures";

const ID = "SBX-CHK001";

describe("an underwriter has the file in Encompass", () => {
  it("refuses a 1003 edit, says who has it, and saves, queues and audits nothing", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    const before = await s.engine.getLoan(ID);
    const r = await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    expect(r.ok).toBe(false);
    expect(r.lockedOut).toBe(true);
    if (!r.ok) expect(r.error).toMatch(/^Locked – Sample Underwriter \(underwriter\) has this file open in Encompass/);
    expect(await s.engine.getLoan(ID)).toEqual(before);
    expect(s.engine.syncState(ID)!.kind).toBe("synced"); // nothing waiting to send
    expect(s.engine.audit(ID)).toEqual([]);
  });

  it("refuses every kind of change to the loan file, by broker or processor: uploads, submits, 1003, fees, pricing, documents (chat stays open: checks/loan-chat.test.ts)", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    const actions: LoanAction[] = [
      { type: "uploadCondition", condId: "a", fileName: "a.pdf" },
      { type: "submitConditions" },
      { type: "addUrlaRow", list: "assets" },
      { type: "setPricing", key: "lockDays", value: 45 },
      { type: "removeFee", id: "x" },
      { type: "renameDoc", docId: "x", name: "y" },
      { type: "orderIcd" },
    ];
    for (const who of [BROKER, PROCESSOR]) for (const a of actions) {
      const r = await s.engine.act(ID, a, ctx(), who);
      expect([a.type, r.ok, r.lockedOut]).toEqual([a.type, false, true]);
    }
  });

  it("shows the lockout for the loan so screens can disable editing", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    expect(s.engine.lockout(ID)).toMatch(/You can still view everything\.$/);
  });

  it("stays locked after the underwriter exits until a new condition sheet is issued", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.enc.closeFile(ID);                                       // exits without issuing conditions
    s.advance(5); await s.engine.tick();
    expect(s.engine.lockout(ID)).toMatch(/^Locked – underwriting is finishing its review \(Sample Underwriter has closed the file in Encompass\)\. Changes open up when the new condition sheet is issued/);
    const r = await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    expect(r).toMatchObject({ ok: false, lockedOut: true });
  });

  it("opens back up once the underwriter has exited AND a new condition sheet is issued, and changes then sync", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.enc.issueConditionSheet(ID);
    s.enc.closeFile(ID);
    s.advance(5); await s.engine.tick();                      // the background check notices both
    expect(s.engine.lockout(ID)).toBeNull();
    const r = await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    expect(r.ok).toBe(true);
    expect(s.enc.getRecord(ID)!.urla.borrowers[0].current.zip).toBe("60614");
  });

  it("a new condition sheet issued while the underwriter is still in the file doesn't unlock it until they exit", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.enc.issueConditionSheet(ID);
    s.advance(5); await s.engine.tick();
    expect(s.engine.lockout(ID)).toMatch(/^Locked – Sample Underwriter \(underwriter\) has this file open/);
    s.enc.closeFile(ID);
    expect((await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER)).ok).toBe(true);
  });

  it("an older condition sheet doesn't count: only one issued after the underwriter claimed the file", async () => {
    const s = makeSync();
    s.enc.issueConditionSheet(ID);                            // an earlier sheet, before this review
    await s.engine.pull();
    s.enc.openFile(ID, UNDERWRITER);
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.enc.closeFile(ID);
    s.advance(5); await s.engine.tick();
    expect(s.engine.lockout(ID)).not.toBeNull();
    s.enc.issueConditionSheet(ID);
    s.advance(5); await s.engine.tick();
    expect(s.engine.lockout(ID)).toBeNull();
  });

  it("the lockout also catches a claim the TPO layer only notices in the background check", async () => {
    const s = makeSync();
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER); // TPO layer has seen the file
    s.enc.openFile(ID, UNDERWRITER);
    s.advance(5); await s.engine.tick();
    expect((await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER)).lockedOut).toBe(true);
  });

  it("the new condition sheet is recorded in the loan's activity and audit log", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.enc.issueConditionSheet(ID);
    s.enc.closeFile(ID);
    await s.engine.pull();
    expect((await s.engine.getLoan(ID))!.activity.at(-1)!.text).toMatch(/New condition sheet issued/);
    expect(s.engine.audit(ID).at(-1)!.action).toMatch(/New condition sheet issued/);
  });

  it("stays locked if Encompass stops answering after the underwriter exits (fails safe)", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.enc.issueConditionSheet(ID);
    s.enc.closeFile(ID);
    s.enc.setOffline(true);
    s.advance(5); await s.engine.tick();
    expect((await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER)).lockedOut).toBe(true);
  });

  it("stays locked if Encompass stops answering while the underwriter has the file (fails safe)", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$45,000" }, ctx(), BROKER);
    s.enc.setOffline(true);
    const r = await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    expect(r).toMatchObject({ ok: false, lockedOut: true });
  });

  it("changes saved before the underwriter claimed the file are kept and sync after release", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER);                           // a processor has it: the change waits
    await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    s.enc.closeFile(ID);
    s.enc.openFile(ID, UNDERWRITER);                           // then the underwriter claims it
    s.advance(15); await s.engine.tick();
    expect(s.engine.syncState(ID)!.kind).toBe("file-in-use");
    expect((await s.engine.getLoan(ID))!.urla.borrowers[0].current.zip).toBe("60614");
    s.enc.closeFile(ID);
    s.advance(15); await s.engine.tick();
    expect(s.enc.getRecord(ID)!.urla.borrowers[0].current.zip).toBe("60614");
  });

  it("the underwriter's own work in Encompass still flows into the TPO layer", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    s.enc.setConditionStatus(ID, "a", "Cleared");
    await s.engine.pull();
    expect((await s.engine.getLoan(ID))!.conditions.find((c) => c.id === "a")!.status).toBe("Cleared");
  });
});

describe("other Encompass locks don't lock the TPO layer", () => {
  it("a lender processor's lock: the change is kept and waits to sync (rule 6)", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER);
    const r = await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    expect(r).toMatchObject({ ok: true, sync: { kind: "file-in-use" } });
    expect(s.engine.lockout(ID)).toBeNull();
  });
  it("a lock whose holder's role Encompass doesn't give is treated as an ordinary lock (changes wait)", async () => {
    const s = makeSync();
    s.enc.openFile(ID, { id: "u1", name: "Unknown Role" });
    expect((await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER)).ok).toBe(true);
  });
});
