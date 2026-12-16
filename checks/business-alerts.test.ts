/**
 * RELIABILITY RULE: plain-English business alerts for unsynced Encompass changes, failed DocMagic orders,
 * failed logins and slow pages. Each alert says what is happening and what to do, with no personal data.
 */
import { describe, expect, it } from "vitest";
import { ALERT_RULES, docMagicAlerts, dueToSend, evaluateAlerts, loginAlerts, slowPageAlerts, unsyncedAlerts, type OpsEvent } from "../lib/ops/alerts";
import { scrubText } from "../lib/ops/scrub";
import { BROKER, ctx, LENDER_USER, makeSync } from "./fixtures";
import { longDigitRuns, realLookingSsns } from "./piiPatterns";

const NOW = Date.parse("2026-12-03T16:00:00Z");
const ago = (mins: number) => NOW - mins * 60_000;

describe("unsynced Encompass changes", () => {
  it("alert once a change has waited past the set time, explaining the locked file and what to do", async () => {
    const s = makeSync({ settings: { alertAfterMins: 30 } });
    s.enc.openFile("SBX-CHK001", LENDER_USER);
    await s.engine.act("SBX-CHK001", { type: "setUrla", path: "borrowers.0.current.zip", value: "60614" }, ctx(), BROKER);
    s.advance(29); await s.engine.tick();
    expect(unsyncedAlerts(s.engine.alerts())).toEqual([]);
    s.advance(1); await s.engine.tick();
    const [a] = unsyncedAlerts(s.engine.alerts());
    expect(a.title).toBe("Loan SBX-CHK001: changes not in Encompass for 30 minutes");
    expect(a.message).toMatch(/Waiting to sync – file in use/);
    expect(a.whatToDo).toMatch(/close it[\s\S]*Never force the file closed/);
    expect(a.severity).toBe("warning");
  });
});

describe("failed DocMagic orders", () => {
  const fail = (loanId: string, mins: number, kind = "Initial CD"): OpsEvent => ({ type: "docmagic-order", at: ago(mins), loanId, packageKind: kind, ok: false, error: "Timeout" });
  it("one failed order raises an alert for that loan; disclosures are urgent", () => {
    const [a] = docMagicAlerts([fail("SBX-1", 2)], NOW);
    expect(a).toMatchObject({ kind: "docmagic-order-failed", severity: "urgent", loanId: "SBX-1" });
    expect(a.title).toBe("DocMagic order failed: Initial CD for loan SBX-1");
    expect(a.whatToDo).toMatch(/TRID/);
  });
  it("several failures in an hour also say DocMagic may be down", () => {
    const alerts = docMagicAlerts([fail("SBX-1", 50), fail("SBX-2", 30), fail("SBX-3", 1, "Closing package")], NOW);
    expect(alerts[0]).toMatchObject({ kind: "docmagic-failing", severity: "urgent" });
    expect(alerts[0].message).toMatch(/3 DocMagic orders failed across 3 loans/);
  });
  it("successful orders and old failures don't alert", () => {
    const okOrder: OpsEvent = { type: "docmagic-order", at: ago(1), loanId: "SBX-1", packageKind: "Initial CD", ok: true };
    expect(docMagicAlerts([okOrder, fail("SBX-2", 120)], NOW)).toEqual([]);
  });
});

describe("failed logins", () => {
  const tries = (user: string, n: number, minsAgo = 1): OpsEvent[] => Array.from({ length: n }, () => ({ type: "login", at: ago(minsAgo), user, ok: false }));
  it(`${ALERT_RULES.loginFailuresPerAccount} failures on one account in ${ALERT_RULES.loginWindowMins} minutes alerts, with the email masked`, () => {
    expect(loginAlerts(tries("pat@lakeshore.example", 4), NOW)).toEqual([]);
    const [a] = loginAlerts(tries("pat@lakeshore.example", 5), NOW);
    expect(a.kind).toBe("login-failures-account");
    expect(a.title).toBe("5 failed sign-ins on account p***@lakeshore.example in 15 minutes");
    expect(a.title).not.toContain("pat@");
  });
  it("many failures across everyone is an urgent, possible password-guessing alert", () => {
    const ev = Array.from({ length: 20 }, (_, i) => tries(`user${i}@x.example`, 1)).flat();
    expect(loginAlerts(ev, NOW)[0]).toMatchObject({ kind: "login-failures-everyone", severity: "urgent" });
  });
  it("successful sign-ins and old failures don't count", () => {
    expect(loginAlerts([...tries("a@x.example", 5, 30), ...tries("a@x.example", 3)], NOW)).toEqual([]);
  });
});

describe("slow pages", () => {
  const load = (page: string, rating: "poor" | "good", mins = 1, metric = "LCP", value = 6200): OpsEvent => ({ type: "page-speed", at: ago(mins), page, metric, value, rating });
  it("3 poor loads of the same page in 15 minutes alerts, naming the page as brokers know it", () => {
    const [a] = slowPageAlerts([load("/", "poor"), load("/", "poor"), load("/", "poor", 2, "LCP", 8100)], NOW);
    expect(a.title).toBe("The Pipeline page is slow (3 slow loads in 15 minutes)");
    expect(a.message).toMatch(/took 8\.1 seconds to show its main content/);
  });
  it("good loads, other pages and old loads don't alert", () => {
    expect(slowPageAlerts([load("/", "poor"), load("/", "poor"), load("/", "good"), load("/pricing", "poor"), load("/", "poor", 40)], NOW)).toEqual([]);
  });
});

describe("sending", () => {
  it("the same alert isn't re-sent until the repeat time passes", () => {
    const [a] = docMagicAlerts([{ type: "docmagic-order", at: ago(1), loanId: "SBX-1", packageKind: "Initial CD", ok: false }], NOW);
    expect(dueToSend([a], {}, NOW)).toHaveLength(1);
    expect(dueToSend([a], { [a.key]: ago(10) }, NOW)).toHaveLength(0);
    expect(dueToSend([a], { [a.key]: ago(60) }, NOW)).toHaveLength(1);
  });
  it("every alert has a title, an explanation and what to do", () => {
    const ev: OpsEvent[] = [
      { type: "docmagic-order", at: ago(1), loanId: "SBX-1", packageKind: "Initial disclosures", ok: false },
      ...Array.from({ length: 5 }, () => ({ type: "login" as const, at: ago(1), user: "a@x.example", ok: false })),
      ...Array.from({ length: 3 }, () => ({ type: "page-speed" as const, at: ago(1), page: "/", metric: "INP", value: 900, rating: "poor" as const })),
    ];
    for (const a of evaluateAlerts(ev, [], NOW)) {
      expect(a.title.length).toBeGreaterThan(10);
      expect(a.message.length).toBeGreaterThan(10);
      expect(a.whatToDo.length).toBeGreaterThan(10);
    }
  });
  it("personal data in an error message never reaches an alert", () => {
    const realish = ["212", "34", "5678"].join("-");
    const [a] = docMagicAlerts([{ type: "docmagic-order", at: ago(1), loanId: "SBX-1", packageKind: "Initial CD", ok: false, error: `Bad SSN ${realish} acct 004412345678` }], NOW);
    expect(realLookingSsns(a.message)).toEqual([]);
    expect(longDigitRuns(a.message)).toEqual([]);
    expect(scrubText("contact pat@lakeshore.example")).toBe("contact p***@lakeshore.example");
  });
});
