/**
 * SAFETY RULE: fake borrower data only. No real-looking SSNs or account numbers in fixtures or logs.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAction } from "../lib/domain/actions";
import type { Loan } from "../lib/los/types";
import { approvedLoan, BROKER, ctx, makeSync, sampleLoans } from "./fixtures";
import { isReferenceField, longDigitRuns, realLookingSsns, stringsIn } from "./piiPatterns";

/* A real-looking SSN for testing the detectors, built from pieces so no SSN-shaped number sits in this file. */
const REALISH = ["212", "34", "5678"];
const REALISH_DASHED = REALISH.join("-"), REALISH_BARE = REALISH.join("");

const ROOT = join(__dirname, "..");
const loans: Loan[] = [approvedLoan(), ...sampleLoans()];

describe("the pattern checks themselves work", () => {
  it("spot real-looking SSNs but allow numbers the SSA never issues", () => {
    expect(realLookingSsns(`SSN ${REALISH_DASHED}`)).toEqual([REALISH_DASHED]);
    expect(realLookingSsns(`SSN ${REALISH_BARE}`)).toEqual([REALISH_BARE]);
    expect(realLookingSsns("900-12-3456 666-12-3456 000-12-3456 212-00-5678 212-34-0000")).toEqual([]);
    expect(longDigitRuns("acct 004412345678 and $300000")).toEqual(["004412345678"]);
    expect(longDigitRuns("Credit report CR50492406")).toEqual([]);
  });
});

describe("sample loans (fixtures) hold no real-looking PII", () => {
  const all = loans.flatMap((l) => stringsIn(l, l.id));

  it("every loan number is synthetic (SBX-)", () => {
    expect(loans.filter((l) => !l.id.startsWith("SBX-")).map((l) => l.id)).toEqual([]);
  });
  it("no value anywhere looks like a real SSN", () => {
    expect(all.filter(([, v]) => realLookingSsns(v).length)).toEqual([]);
  });
  it("SSNs are stored as the last 4 digits only", () => {
    const bad = loans.flatMap((l) => l.urla.borrowers.map((b) => b.ssnLast4)).filter((s) => !/^\d{4}$|^$/.test(s));
    expect(bad).toEqual([]);
  });
  it("account numbers are stored as the last 4 digits only", () => {
    const accounts = all.filter(([p]) => /\.account$/.test(p));
    expect(accounts.length).toBeGreaterThan(0);
    expect(accounts.filter(([, v]) => !/^\d{0,4}$/.test(v))).toEqual([]);
  });
  it("no value holds a full-length account number (8+ digits in a row)", () => {
    expect(all.filter(([p, v]) => !isReferenceField(p) && longDigitRuns(v).length)).toEqual([]);
  });
});

describe("test and fixture files hold no real-looking PII", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      if (["node_modules", ".next", ".git", "public"].includes(n)) continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(test|spec)\.tsx?$/.test(n) || /^mock.*\.ts$/.test(n) || p.startsWith(join(ROOT, "checks")) || p.startsWith(join(ROOT, "e2e"))) files.push(p);
    }
  };
  walk(ROOT);

  it("finds the files to scan", () => expect(files.length).toBeGreaterThan(10));
  it("no real-looking SSN appears in any of them", () => {
    const hits = files.flatMap((f) => realLookingSsns(readFileSync(f, "utf8")).map((h) => `${relative(ROOT, f)}: ${h}`));
    expect(hits).toEqual([]);
  });
});

describe("logs hold no real-looking PII", () => {
  let printed: string[] = [];
  beforeEach(() => {
    printed = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const)
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => { printed.push(args.map(String).join(" ")); });
  });
  afterEach(() => vi.restoreAllMocks());

  it("activity logs and condition messages on the sample loans are clean", () => {
    const logs = loans.flatMap((l) => [...l.activity.map((a) => a.text), ...l.conditions.flatMap((c) => c.messages.map((m) => m.text))]);
    expect(logs.filter((t) => realLookingSsns(t).length || longDigitRuns(t).length)).toEqual([]);
  });

  it("typing a full SSN into the 1003 is refused, and the full number is not echoed back or logged", () => {
    const r = runAction(approvedLoan(), { type: "setUrla", path: "borrowers.0.ssnLast4", value: REALISH_DASHED }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).not.toContain("5678");
    expect(printed.join("\n")).not.toContain(REALISH_DASHED);
  });

  it("a full upload → submit → sync workflow prints and logs nothing that looks like PII", async () => {
    const s = makeSync({ loans });
    await s.engine.act("SBX-CHK001", { type: "uploadCondition", condId: "a", fileName: "bank-statement.pdf" }, ctx(), BROKER);
    await s.engine.act("SBX-CHK001", { type: "submitConditions" }, ctx(), BROKER);
    s.enc.setConditionStatus("SBX-CHK001", "a", "Rejected", "Missing page 3");
    await s.engine.pull();
    const after = (await s.engine.getLoan("SBX-CHK001"))!;
    const texts = [...printed, ...stringsIn(s.enc.changesSince(0)).map(([, v]) => v), ...after.activity.map((a) => a.text), ...s.store.conflicts().map((c) => JSON.stringify(c))];
    expect(texts.filter((t) => realLookingSsns(t).length || longDigitRuns(t).length)).toEqual([]);
  });
});
