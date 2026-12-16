/**
 * PRODUCT RULE 1: uploading a condition never submits it. A separate Submit sends uploaded conditions.
 * Partial submits and resubmits are allowed.
 */
import { describe, expect, it } from "vitest";
import { runAction } from "../lib/domain/actions";
import { turn } from "../lib/domain/pipeline";
import { S } from "../lib/domain/stages";
import { approvedLoan, cond, ctx, ok, statuses } from "./fixtures";

const upload = (l: ReturnType<typeof approvedLoan>, condId: string, fileName = `${condId}-doc.pdf`) =>
  ok(runAction(l, { type: "uploadCondition", condId, fileName }, ctx()));
const submit = (l: ReturnType<typeof approvedLoan>) => ok(runAction(l, { type: "submitConditions" }, ctx()));

describe("Uploading a condition does not submit it", () => {
  it("an upload leaves the condition 'Uploaded', not 'Submitted', and the loan stays Approved with Conditions", () => {
    const l = upload(approvedLoan(), "a");
    expect(l.conditions.find((c) => c.id === "a")!.status).toBe("Uploaded");
    expect(l.stage).toBe(S.AWC);
    expect(l.activity.some((x) => /submit/i.test(x.text))).toBe(false);
  });

  it("uploading every open condition still submits nothing", () => {
    let l = approvedLoan();
    for (const id of ["a", "b", "c"]) l = upload(l, id);
    expect(statuses(l)).toEqual({ a: "Uploaded", b: "Uploaded", c: "Uploaded", d: "Cleared" });
    expect(l.stage).toBe(S.AWC);
  });

  it("adding a second file to an uploaded condition keeps it waiting for Submit", () => {
    const l = upload(upload(approvedLoan(), "a", "page1.pdf"), "a", "page2.pdf");
    const a = l.conditions.find((c) => c.id === "a")!;
    expect(a.status).toBe("Uploaded");
    expect(a.docs).toEqual(["page1.pdf", "page2.pdf"]);
  });

  it("the pipeline tells the partner to press Submit after uploading", () => {
    expect(turn(upload(approvedLoan(), "a")).detail).toMatch(/Submit 1 uploaded condition/);
  });
});

describe("Submit sends uploaded conditions", () => {
  it("Submit with nothing uploaded is refused", () => {
    expect(runAction(approvedLoan(), { type: "submitConditions" }, ctx()).ok).toBe(false);
  });

  it("a partial submit (only some conditions uploaded) works; the rest stay as they were", () => {
    const l = submit(upload(approvedLoan(), "a"));
    expect(statuses(l)).toEqual({ a: "Submitted", b: "Outstanding", c: "Rejected", d: "Cleared" });
    expect(l.stage).toBe(S.CSU);
  });

  it("a second partial submit later sends only the newly uploaded condition", () => {
    const first = submit(upload(approvedLoan(), "a"));
    const second = submit(upload(first, "b"));
    expect(statuses(second)).toEqual({ a: "Submitted", b: "Submitted", c: "Rejected", d: "Cleared" });
  });

  it("a resubmit after underwriting rejects a condition works and clears the old rejection reason", () => {
    const rejected = approvedLoan({ stage: S.CSU, stageEntered: Array(S.CSU + 1).fill("2026-11-20"),
      conditions: [cond("a", "Submitted"), { ...cond("c", "Rejected"), reason: "Missing page 3" }] });
    const l = submit(upload(rejected, "c", "c-all-pages.pdf"));
    const c = l.conditions.find((x) => x.id === "c")!;
    expect(c.status).toBe("Submitted");
    expect(c.reason).toBeUndefined();
    expect(l.activity.at(-1)!.text).toMatch(/Resubmitted 1 condition/);
  });
});
