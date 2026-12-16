/**
 * LOAN CHAT (spec: specs/loan-chat.md). Chat is conversation, not a change to the loan file:
 * open during an underwriter lockout (Zach, 2026-12-16), no section hold, recorded in the audit log, and copied to the
 * loan's Encompass conversation log (Zach, 2026-12-16).
 */
import { describe, expect, it } from "vitest";
import { BROKER, ctx, makeSync, PROCESSOR, UNDERWRITER } from "./fixtures";
import type { LoanAction } from "../lib/domain/actions";

const ID = "SBX-CHK001";
const say = (text: string, role: "Broker" | "Processor" | "Underwriter" | "Account executive" | "Lender ops" | "Lock desk", condId?: string): LoanAction =>
  ({ type: "chat", text, condId, who: { name: `Sample ${role}`, role } });

describe("loan chat in the sync engine", () => {
  it("a broker can ask and an underwriter can answer while the underwriter has the file locked (AC7)", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    expect((await s.engine.act(ID, { type: "setUrla", path: "assets.0.value", value: "$1" }, ctx(), BROKER)).lockedOut).toBe(true); // edits still locked
    const q = await s.engine.act(ID, say("Do you need the full bank statement or just page 3?", "Broker"), ctx(), BROKER);
    expect(q.ok).toBe(true);
    const a = await s.engine.act(ID, say("Just page 3, thanks.", "Underwriter"), ctx(), BROKER);
    expect(a.ok).toBe(true);
    expect((await s.engine.getLoan(ID))!.chat!.map((m) => m.role)).toEqual(["Broker", "Underwriter"]);
  });

  it("condition messages also stay open during the lockout", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    expect((await s.engine.act(ID, { type: "message", condId: "a", text: "Attached all pages" }, ctx(), BROKER)).ok).toBe(true);
  });

  it("two people can chat at the same time: no section hold is taken or needed (AC7)", async () => {
    const s = makeSync();
    expect((await s.engine.act(ID, say("Question from the broker", "Broker"), ctx(), BROKER)).ok).toBe(true);
    expect((await s.engine.act(ID, say("Question from the processor", "Processor"), ctx(), PROCESSOR)).ok).toBe(true);
    expect(s.engine.holders(ID)).toEqual([]);
  });

  it("a condition-tagged message lands on that condition (AC3)", async () => {
    const s = makeSync();
    await s.engine.act(ID, say("Page 3 coming today", "Processor", "a"), ctx(), PROCESSOR);
    expect((await s.engine.getLoan(ID))!.conditions.find((c) => c.id === "a")!.messages.at(-1)).toMatchObject({ role: "Processor", text: "Page 3 coming today" });
  });

  it("every message is in the audit log: who, what, when (AC8)", async () => {
    const s = makeSync();
    await s.engine.act(ID, say("When can we expect CTC?", "Broker"), ctx(), BROKER);
    const [e] = s.engine.audit(ID);
    expect(e).toMatchObject({ action: "Posted in the loan chat", who: { name: "Sample Broker", role: "Broker" }, at: s.now() });
    expect(e.changes).toContainEqual({ field: "Chat message 1: text", from: "", to: "When can we expect CTC?" });
  });

  it("every message is copied to the loan's Encompass conversation log, with the condition named (AC10)", async () => {
    const s = makeSync();
    await s.engine.act(ID, say("When can we expect CTC?", "Broker"), ctx(), BROKER);
    await s.engine.act(ID, say("Page 3 coming today", "Processor", "a"), ctx(), PROCESSOR);
    await s.engine.act(ID, say("This week, once page 3 is in.", "Underwriter"), ctx(), BROKER);
    const log = s.enc.getRecord(ID)!.conversationLog!.slice(-3);
    expect(log.map((e) => [e.from, e.role, e.text, e.about])).toEqual([
      ["Sample Broker", "Broker", "When can we expect CTC?", undefined],
      ["Sample Processor", "Processor", "Page 3 coming today", "Condition: Condition a"],
      ["Sample Underwriter", "Underwriter", "This week, once page 3 is in.", undefined]]);
    expect(s.engine.syncState(ID)!.kind).toBe("synced");
  });

  it("each message is copied once, and the copy doesn't bounce back as an Encompass change", async () => {
    const s = makeSync();
    const before = s.enc.getRecord(ID)!.conversationLog!.length;   // sample messages already there
    await s.engine.act(ID, say("Hello", "Broker"), ctx(), BROKER);
    s.advance(20); await s.engine.tick();
    expect(s.enc.getRecord(ID)!.conversationLog!.length).toBe(before + 1);
    expect(await s.engine.pull()).toEqual([]);
  });

  it("while someone has the file locked in Encompass, the message shows in TPO Layer at once and the copy waits, then goes through", async () => {
    const s = makeSync();
    s.enc.openFile(ID, UNDERWRITER);
    const r = await s.engine.act(ID, say("Any update on the review?", "Broker"), ctx(), BROKER);
    expect(r).toMatchObject({ ok: true, sync: { kind: "file-in-use" } });
    expect((await s.engine.getLoan(ID))!.chat!.at(-1)!.text).toBe("Any update on the review?");
    expect(s.enc.getRecord(ID)!.conversationLog!.some((e) => e.text === "Any update on the review?")).toBe(false);
    s.enc.closeFile(ID);
    s.advance(15); await s.engine.tick();
    expect(s.enc.getRecord(ID)!.conversationLog!.some((e) => e.text === "Any update on the review?")).toBe(true);
  });
});
