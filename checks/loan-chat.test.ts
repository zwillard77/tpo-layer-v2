/**
 * LOAN CHAT (spec: specs/loan-chat.md). Chat is conversation, not a change to the loan file:
 * open during an underwriter lockout (Zach, 2026-12-16), no section hold, recorded in the audit log, not sent to Encompass.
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

  it("messages are not sent to Encompass (TPO Layer only for now) (AC8)", async () => {
    const s = makeSync();
    const v = s.enc.version();
    await s.engine.act(ID, say("Hello", "Broker"), ctx(), BROKER);
    await s.engine.act(ID, { type: "message", condId: "a", text: "On a condition" }, ctx(), BROKER);
    expect(s.enc.version()).toBe(v);
    expect(s.engine.syncState(ID)!.kind).toBe("synced");
  });
});
