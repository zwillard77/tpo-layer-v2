import { describe, expect, it } from "vitest";
import { toDate, type Now } from "./calendar";
import { runAction, type LoanAction } from "./actions";
import type { Ctx } from "./pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "../pricing/config";
import { creditStatus, currentReport, middle, repScore, reissueFrom, VENDORS } from "./credit";
import { ausInputs, bestEngine, cantRun, latestRun, runEngine, staleReasons } from "./aus";
import type { Loan } from "../los/types";

const today = toDate("2026-12-08");
const ctx: Ctx = { now: { day: today, mins: 600 } as Now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing: defaultConfig(today) };
const loans = mockLoans(today);
const byName = (n: string) => loans.find((l) => l.borrower.includes(n))!;
const run = (l: Loan, a: LoanAction) => { const r = runAction(l, a, ctx); if (!r.ok) throw new Error(r.error); return r.loan; };

describe("credit", () => {
  it("middle score and representative score", () => {
    expect(middle([700, 720, 710])).toBe(710);
    expect(middle([700, null, 690])).toBe(690);
    expect(middle([null, 702, null])).toBe(702);
    expect(middle([null, null, null])).toBeNull();
  });
  it("every sample loan's report gives the loan's score, one score per bureau per borrower", () => {
    for (const l of loans) {
      const r = currentReport(l)!;
      expect(repScore(r)).toBe(l.fico);
      expect(r.borrowers.length).toBe(l.urla.borrowers.length);
    }
  });
  it("expiration: 120 days from the pull; flags reports that expire before closing", () => {
    const andre = byName("Coleman"), s = creditStatus(andre, today);
    expect(s.beforeClosing).toBe(true);
    expect(s.level).toBe("bad");
    expect(creditStatus(byName("Okafor"), today).level).toBe("ok");
  });
  it("reissue adds the report, keeps its own pull date, updates the score and files it in Documents", () => {
    let l = byName("Ethan");
    const n = l.docs.length;
    l = run(l, { type: "reissueCredit", vendor: VENDORS[1], reference: "4r7-q92-kd", as: "broker" });
    const r = currentReport(l)!;
    expect(r.id).toBe("4R7Q92KD");
    expect(r.kind).toBe("Reissue");
    expect(l.fico).toBe(repScore(r));
    expect(r.pulled <= "2026-12-08").toBe(true);
    expect(l.docs.length).toBe(n + 1);
    expect(l.docs.at(-1)!.folder).toBe("Credit");
    // the same reference always gives the same report (replay-safe)
    expect(reissueFrom(byName("Ethan"), VENDORS[1], "4R7Q92KD", "2026-12-08T10:00", "Broker").borrowers).toEqual(r.borrowers);
  });
  it("refuses bad references, unknown agencies and duplicates", () => {
    const l = byName("Okafor"), bad = (a: LoanAction) => expect(runAction(l, a, ctx).ok).toBe(false);
    bad({ type: "reissueCredit", vendor: VENDORS[0], reference: "12" });
    bad({ type: "reissueCredit", vendor: "Real Bureau Inc", reference: "ABC12345" });
    bad({ type: "reissueCredit", vendor: VENDORS[0], reference: currentReport(l)!.id });
  });
  it("a new pull is dated today; only one per day", () => {
    let l = byName("Ethan");
    l = run(l, { type: "orderCredit", vendor: VENDORS[0] });
    expect(currentReport(l)!.pulled).toBe("2026-12-08");
    expect(creditStatus(l, today).level).toBe("ok");
    expect(runAction(l, { type: "orderCredit", vendor: VENDORS[0] }, ctx).ok).toBe(false);
  });
});

describe("dual AUS", () => {
  it("sample loans: DU and LPA run from processing on; Non-QM and early loans have none", () => {
    for (const l of loans) {
      if (/Non-QM/.test(l.program) || l.stage < 3) expect(l.aus.length).toBe(0);
      else expect(l.aus.map((r) => r.engine)).toEqual(["DU", "LPA"]);
    }
  });
  it("the engines can disagree (why lenders run both)", () => {
    const l = byName("Foster");
    expect(latestRun(l, "DU")!.rec).toBe("Approve/Eligible");
    expect(latestRun(l, "LPA")!.rec).toBe("Caution");
    expect(bestEngine(l)).toBe("DU");
  });
  it("DTI over 50% is a refer on both; jumbo is ineligible", () => {
    const v = byName("Alvarez");
    expect(latestRun(v, "DU")!.rec).toBe("Refer with Caution");
    expect(latestRun(v, "LPA")!.rec).toBe("Caution");
    expect(latestRun(byName("Okafor"), "DU")!.rec).toBe("Approve/Ineligible");
  });
  it("can't run without a current credit report, or on Non-QM", () => {
    const l = byName("Coleman");
    expect(cantRun({ ...l, credit: [] }, today)).toMatch(/credit report/);
    expect(cantRun({ ...l, program: "Non-QM 30-yr fixed" }, today)).toMatch(/Non-QM/);
  });
  it("run both, then rerun is flagged when the loan changes; choosing findings", () => {
    let l = byName("Hannah");
    l = run(l, { type: "runAus", engines: ["DU", "LPA"], as: "broker" });
    const du = latestRun(l, "DU")!;
    expect(du.n).toBe(2);
    expect(du.caseId).toBe(l.aus[0].caseId); // same DU casefile, next submission
    expect(staleReasons(l, du)).toEqual([]);
    l = run(l, { type: "orderCredit", vendor: VENDORS[2] });
    expect(staleReasons(l, latestRun(l, "DU")!).join(" ")).toMatch(/New credit report/);
    l = run(l, { type: "chooseAus", engine: "LPA" });
    expect(l.ausChoice).toBe("LPA");
    expect(l.docs.filter((d) => d.folder === "Underwriting" && /findings/.test(d.name)).length).toBe(4);
  });
  it("a Refer can't be chosen for underwriting", () => {
    expect(runAction(byName("Alvarez"), { type: "chooseAus", engine: "DU" }, ctx).ok).toBe(false);
  });
  it("is deterministic: same loan and time, same findings", () => {
    const l = byName("Rachel");
    expect(runEngine("LPA", l, "2026-12-08T10:00", "Broker")).toEqual(runEngine("LPA", l, "2026-12-08T10:00", "Broker"));
    expect(ausInputs(l).fico).toBe(l.fico);
  });
});
