import { describe, expect, it } from "vitest";
import { chatKey, chatOpenThrough, chatProblem, chatThread, sideOf, unreadCount, CHAT_ROLES } from "./chat";
import { runAction } from "./actions";
import { toDate } from "./calendar";
import type { Ctx } from "./pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import type { Loan } from "../los/types";

const ctx: Ctx = { now: { day: toDate("2026-12-05"), mins: 600 }, settings: MOCK_SETTINGS, partner: MOCK_PARTNER };
const loans = mockLoans(toDate("2026-12-03"));
const withConds = () => structuredClone(loans.find((l) => l.conditions.some((c) => c.messages.length) && !l.side)!);
const ok = (r: ReturnType<typeof runAction>) => { if (!r.ok) throw new Error(r.error); return r.loan; };
const BROKER = { name: "Alicia Moreno", role: "Broker" } as const;
const UW = { name: "Dana Whitfield", role: "Underwriter" } as const;
const post = (l: Loan, who: { name: string; role: string }, text: string, condId?: string) =>
  runAction(l, { type: "chat", text, condId, who: { name: who.name, role: who.role as never } }, ctx);

describe("who is on which side", () => {
  it("partner roles and lender roles", () => {
    expect(CHAT_ROLES.partner).toEqual(["Broker", "Processor"]);
    expect(CHAT_ROLES.lender).toEqual(["Underwriter", "Account executive", "Lender ops", "Lock desk"]);
    expect(["Broker", "Processor"].map((r) => sideOf({ from: "x", role: r }))).toEqual(["partner", "partner"]);
    expect(["Underwriter", "Account executive", "Lender ops", "Lock desk"].map((r) => sideOf({ from: "x", role: r }))).toEqual(["lender", "lender", "lender", "lender"]);
  });
  it("older condition messages without a role: 'Underwriter' is the lender, 'You' is the partner", () => {
    expect(sideOf({ from: "Underwriter" })).toBe("lender");
    expect(sideOf({ from: "You" })).toBe("partner");
  });
});

describe("posting (AC2, AC4, AC5, AC9)", () => {
  it("a broker posts to the whole loan; an underwriter replies", () => {
    let l = ok(post(withConds(), BROKER, "  Is the VOE enough for the new job?  "));
    l = ok(post(l, UW, "Yes, with a paystub dated within 30 days."));
    expect(l.chat!.map((m) => [m.from, m.role, m.text])).toEqual([
      ["Alicia Moreno", "Broker", "Is the VOE enough for the new job?"],
      ["Dana Whitfield", "Underwriter", "Yes, with a paystub dated within 30 days."]]);
  });
  it("every lender role can reply, and both partner roles can ask", () => {
    let l = withConds();
    for (const role of [...CHAT_ROLES.partner, ...CHAT_ROLES.lender]) l = ok(post(l, { name: `Sample ${role}`, role }, `From ${role}`));
    expect(l.chat).toHaveLength(6);
  });
  it("a message tagged to a condition is stored on that condition (AC3)", () => {
    const base = withConds(), c = base.conditions[0];
    const l = ok(post(base, BROKER, "Uploading page 3 today", c.id));
    expect(l.conditions[0].messages.at(-1)).toMatchObject({ from: "Alicia Moreno", role: "Broker", text: "Uploading page 3 today" });
    expect(l.chat ?? []).toEqual([]);
  });
  it("posting never changes a condition's status or the loan's stage (rule 1)", () => {
    const base = withConds();
    const l = ok(post(base, BROKER, "Question", base.conditions[0].id));
    expect(l.conditions.map((c) => c.status)).toEqual(base.conditions.map((c) => c.status));
    expect(l.stage).toBe(base.stage);
  });
  it("refuses empty, too-long, unknown-condition and unknown-role messages", () => {
    const l = withConds();
    expect(post(l, BROKER, "   ").ok).toBe(false);
    expect(post(l, BROKER, "x".repeat(1001)).ok).toBe(false);
    expect(post(l, BROKER, "hi", "no-such-condition").ok).toBe(false);
    expect(post(l, { name: "Someone", role: "Borrower" }, "hi").ok).toBe(false);
  });
  it("refuses a full SSN or account number, and says to use the last 4 (AC5)", () => {
    const ssn = ["212", "34", "5678"].join("-");
    for (const text of [`Borrower SSN is ${ssn}`, "Acct 004412345678 at First Bank"]) {
      const r = post(withConds(), BROKER, text);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/last 4/);
    }
    expect(chatProblem("Loan amount $356,000, call 312-555-0199, last 4 of the account 4417")).toBeNull();
  });
  describe("withdrawn, denied and cancelled loans: chat stays open 30 days from the status date (AC9, Zach 2026-12-16)", () => {
    const closedOn = (type: "Withdrawn" | "Denied" | "Cancelled") => { const l = withConds(); l.side = { type, date: "2026-11-01", reason: "x" }; return l; };
    const on = (day: string): Ctx => ({ ...ctx, now: { day: toDate(day), mins: 600 } });
    const ask = (l: Loan, day: string) => runAction(l, { type: "chat", text: "Why was this denied?", who: { name: BROKER.name, role: "Broker" } }, on(day));
    for (const type of ["Withdrawn", "Denied", "Cancelled"] as const) it(`${type}: open through day 30, read-only from day 31`, () => {
      expect(ask(closedOn(type), "2026-11-01").ok).toBe(true);
      expect(ask(closedOn(type), "2026-12-01").ok).toBe(true);          // day 30
      const r = ask(closedOn(type), "2026-12-02");                         // day 31
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe(`This loan was ${type.toLowerCase()} on Nov 1. Its chat stayed open for 30 days and is now read-only.`);
    });
    it("everything else on a closed-out loan stays locked, even within the 30 days", () => {
      const l = closedOn("Denied"), c = l.conditions[0];
      expect(runAction(l, { type: "message", condId: c.id, text: "hi" }, on("2026-11-05")).ok).toBe(false);
      expect(runAction(l, { type: "uploadCondition", condId: c.id, fileName: "a.pdf" }, on("2026-11-05")).ok).toBe(false);
    });
    it("tells the screen until when the chat is open", () => {
      expect(chatOpenThrough(closedOn("Denied"))).toBe("2026-12-01");
      expect(chatOpenThrough(withConds())).toBeNull();
    });
  });
});

describe("the conversation (AC1, AC3)", () => {
  it("merges loan messages and condition messages in time order, naming the condition", () => {
    const base = withConds();
    const tagged = base.conditions.find((c) => c.messages.length)!;
    const l = ok(post(base, BROKER, "General question"));
    const t = chatThread(l);
    const fromCond = t.find((m) => m.condId === tagged.id)!;
    expect(fromCond.condText).toBe(tagged.text);
    expect(t.at(-1)).toMatchObject({ text: "General question", side: "partner" });
    expect(t.at(-1)!.condId).toBeUndefined();
    expect(t.map((m) => m.at)).toEqual([...t.map((m) => m.at)].sort());
  });
});

describe("unread (AC6)", () => {
  it("counts the other side's messages the viewer hasn't seen, and clears once they're seen", () => {
    let l = ok(post(withConds(), BROKER, "Q1"));
    l = ok(post(l, UW, "A1"));
    const thread = chatThread(l);
    const fromLender = thread.filter((m) => m.side === "lender"), fromPartner = thread.filter((m) => m.side === "partner");
    expect(unreadCount(l.id, thread, "partner", new Set())).toBe(fromLender.length);
    expect(unreadCount(l.id, thread, "lender", new Set())).toBe(fromPartner.length);
    expect(unreadCount(l.id, thread, "partner", new Set(thread.map((m) => chatKey(l.id, m))))).toBe(0);
    expect(fromLender.length).toBeGreaterThan(0);
  });
});
