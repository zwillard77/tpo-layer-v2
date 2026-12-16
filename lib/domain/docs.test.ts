import { describe, expect, it } from "vitest";
import { toDate, type Now } from "./calendar";
import { replay, runAction, type FileMeta, type LoanAction } from "./actions";
import type { Ctx } from "./pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "../pricing/config";
import { FOLDERS, current, folderCounts, folderForCondition, guessFolder } from "./docs";
import type { Loan } from "../los/types";

const today = toDate("2026-12-03");
const ctx: Ctx = { now: { day: today, mins: 600 } as Now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing: defaultConfig(today) };
const loans = mockLoans(today);
const byName = (n: string) => loans.find((l) => l.borrower.includes(n))!;
const file = (fileName: string, key = "k-" + fileName): FileMeta => ({ fileName, size: 12345, mime: "application/pdf", key });
const run = (l: Loan, a: LoanAction) => { const r = runAction(l, a, ctx); if (!r.ok) throw new Error(r.error); return r.loan; };

describe("folders", () => {
  it("sorts condition documents into eFolder-style folders", () => {
    expect(folderForCondition("Two most recent pay stubs")).toBe("Income and employment");
    expect(folderForCondition("Signed IRS Form 4506-C")).toBe("Income and employment");
    expect(folderForCondition("Most recent month's bank statement, all pages")).toBe("Assets");
    expect(folderForCondition("Gift letter and proof of donor funds transfer")).toBe("Assets");
    expect(folderForCondition("Letter of explanation for recent credit inquiries")).toBe("Credit");
    expect(folderForCondition("Homeowners insurance declarations page with mortgagee clause")).toBe("Insurance");
    expect(folderForCondition("Final title commitment with updated vesting")).toBe("Title and closing");
    expect(folderForCondition("Settlement agent wire instructions, verified by phone")).toBe("Title and closing");
    expect(folderForCondition("Something nobody planned for")).toBe("Conditions: other");
  });
  it("guesses a folder from a file name", () => {
    expect(guessFolder("appraisal_invoice.pdf")).toBe("Invoices");
    expect(guessFolder("W2_2025.pdf")).toBe("Income and employment");
    expect(guessFolder("scan0001.pdf")).toBe("Other");
  });
  it("every sample loan has documents, all in known folders, and counts add up", () => {
    for (const l of loans) {
      expect(l.docs.length).toBeGreaterThan(1);
      for (const d of l.docs) expect(FOLDERS).toContain(d.folder);
      expect(Object.values(folderCounts(l)).reduce((a, b) => a + b, 0)).toBe(l.docs.length);
      for (const c of l.conditions) expect(l.docs.filter((d) => d.condId === c.id).length).toBe(c.docs.length);
    }
  });
});

describe("uploads land in the file manager", () => {
  it("a condition upload adds a document in the right folder, tagged to the condition", () => {
    let l = byName("Okafor");
    const c = l.conditions.find((x) => x.status === "Outstanding" || x.status === "Rejected")!;
    l = run(l, { type: "uploadCondition", condId: c.id, fileName: "upload1.pdf", file: file("upload1.pdf") });
    const d = l.docs.at(-1)!;
    expect(d.condId).toBe(c.id);
    expect(d.folder).toBe(folderForCondition(c.text));
    expect(d.source).toBe("Condition");
    expect(current(d).key).toBe("k-upload1.pdf");
  });
  it("re-uploading the same file name for the same condition makes version 2", () => {
    let l = byName("Okafor");
    const c = l.conditions.find((x) => x.status === "Outstanding" || x.status === "Rejected")!;
    l = run(l, { type: "uploadCondition", condId: c.id, fileName: "stmt.pdf", file: file("stmt.pdf", "a") });
    const n = l.docs.length;
    l = run(l, { type: "uploadCondition", condId: c.id, fileName: "stmt.pdf", file: file("stmt.pdf", "b") });
    expect(l.docs.length).toBe(n);
    expect(l.docs.at(-1)!.versions.map((v) => v.key)).toEqual(["a", "b"]);
  });
  it("an ICD item upload is filed (HOI goes to Insurance)", () => {
    const l0 = loans.find((l) => !l.req.hoi)!;
    const l = run(l0, { type: "uploadIcdItem", item: "hoi", fileName: "binder.pdf", file: file("binder.pdf") });
    expect(l.docs.at(-1)!.folder).toBe("Insurance");
    expect(l.docs.at(-1)!.source).toBe("ICD item");
  });
  it("old saved uploads without a file still replay, with only the name", () => {
    const l0 = byName("Okafor"), c = l0.conditions.find((x) => x.status === "Outstanding" || x.status === "Rejected")!;
    const [l] = replay([l0], [{ loanId: l0.id, action: { type: "uploadCondition", condId: c.id, fileName: "old.pdf" }, at: "2026-12-01T10:00:00", mins: 600 }]);
    expect(current(l.docs.at(-1)!)).toMatchObject({ fileName: "old.pdf", key: "" });
  });
});

describe("direct uploads, versions, rename and move", () => {
  it("adds, versions, renames and moves a document, logging each step", () => {
    let l = byName("Okafor");
    l = run(l, { type: "addDoc", folder: "Assets", name: "  Retirement statement ", file: file("401k.pdf") });
    const id = l.docs.at(-1)!.id;
    expect(l.docs.at(-1)!.name).toBe("Retirement statement");
    l = run(l, { type: "addDoc", folder: "Assets", name: "x", docId: id, file: file("401k_all_pages.pdf") });
    expect(l.docs.find((d) => d.id === id)!.versions.length).toBe(2);
    l = run(l, { type: "renameDoc", docId: id, name: "401(k) statement" });
    l = run(l, { type: "moveDoc", docId: id, folder: "Other" });
    const d = l.docs.find((x) => x.id === id)!;
    expect([d.name, d.folder]).toEqual(["401(k) statement", "Other"]);
    expect(l.activity.slice(-4).map((a) => a.text)).toEqual([
      "Uploaded 401k.pdf to Assets", "Uploaded version 2 of Retirement statement (401k_all_pages.pdf)",
      "Renamed document Retirement statement to 401(k) statement", "Moved 401(k) statement from Other to Other".replace("from Other", "from Assets"),
    ]);
  });
  it("refuses bad files and bad input", () => {
    const l = byName("Okafor"), d = l.docs[0];
    const bad = (a: LoanAction) => expect(runAction(l, a, ctx).ok).toBe(false);
    bad({ type: "addDoc", folder: "Assets", name: "x", file: file("virus.exe") });
    bad({ type: "addDoc", folder: "Assets", name: "x", file: { ...file("big.pdf"), size: 26 * 1024 * 1024 } });
    bad({ type: "addDoc", folder: "Assets", name: " ", file: file("a.pdf") });
    bad({ type: "addDoc", folder: "Nope" as never, name: "x", file: file("a.pdf") });
    bad({ type: "renameDoc", docId: d.id, name: d.name });
    bad({ type: "moveDoc", docId: d.id, folder: d.folder });
    bad({ type: "moveDoc", docId: "missing", folder: "Other" });
  });
});

describe("underwriter review, descriptions, comments, new flags", () => {
  it("only the underwriter can clear or reject; rejecting needs a reason", () => {
    const l = byName("Okafor"), d = l.docs.find((x) => x.source === "Condition")!;
    expect(runAction(l, { type: "reviewDoc", docId: d.id, status: "Cleared" }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "reviewDoc", docId: d.id, status: "Cleared", as: "broker" }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "reviewDoc", docId: d.id, status: "Rejected", as: "uw" }, ctx).ok).toBe(false);
  });
  it("clear, reject and undo; the decision covers the reviewed version only", async () => {
    const { reviewStatus } = await import("./docs");
    let l = byName("Okafor");
    l = run(l, { type: "addDoc", folder: "Assets", name: "Bank statement", file: file("bs.pdf"), as: "broker" });
    const id = l.docs.at(-1)!.id, doc = () => l.docs.find((x) => x.id === id)!;
    expect(reviewStatus(doc())).toBe("Awaiting review");
    l = run(l, { type: "reviewDoc", docId: id, status: "Rejected", reason: "Missing page 3", as: "uw" });
    expect(reviewStatus(doc())).toBe("Rejected");
    expect(doc().review!.reason).toBe("Missing page 3");
    l = run(l, { type: "addDoc", folder: "Assets", name: "x", docId: id, file: file("bs_all.pdf"), as: "broker" });
    expect(reviewStatus(doc())).toBe("Awaiting review");
    l = run(l, { type: "reviewDoc", docId: id, status: "Cleared", as: "uw" });
    expect(reviewStatus(doc())).toBe("Cleared");
    expect(doc().review!.v).toBe(2);
    l = run(l, { type: "reviewDoc", docId: id, status: "Awaiting review", as: "uw" });
    expect(reviewStatus(doc())).toBe("Awaiting review");
    expect(l.activity.slice(-3).map((a) => a.text)).toEqual(["Uploaded version 2 of Bank statement (bs_all.pdf)", "Underwriter cleared Bank statement (v2)", "Underwriter reopened Bank statement for review"]);
  });
  it("document-only: clearing a document doesn't change its condition", () => {
    let l = byName("Okafor");
    const d = l.docs.find((x) => x.condId && l.conditions.find((c) => c.id === x.condId)!.status !== "Cleared")!;
    const before = l.conditions.find((c) => c.id === d.condId)!.status;
    l = run(l, { type: "reviewDoc", docId: d.id, status: "Cleared", as: "uw" });
    expect(l.conditions.find((c) => c.id === d.condId)!.status).toBe(before);
  });
  it("seeded reviews match the condition: cleared and rejected conditions' documents", async () => {
    const { reviewStatus } = await import("./docs");
    for (const l of loans) for (const d of l.docs) {
      const c = d.condId ? l.conditions.find((x) => x.id === d.condId) : undefined;
      if (c?.status === "Cleared") expect(reviewStatus(d)).toBe("Cleared");
      if (c?.status === "Rejected") expect(reviewStatus(d)).toBe("Rejected");
      if (d.versions.at(-1)!.by === "Lender") expect(reviewStatus(d)).toBe("Not for review");
    }
  });
  it("descriptions and comments, signed by role", () => {
    let l = byName("Okafor");
    const id = l.docs[0].id;
    l = run(l, { type: "describeDoc", docId: id, text: "  Signed at application  " });
    expect(l.docs[0].description).toBe("Signed at application");
    l = run(l, { type: "commentDoc", docId: id, text: "Page 4 is cut off", as: "uw" });
    l = run(l, { type: "commentDoc", docId: id, text: "Re-scanned, see v3", as: "broker" });
    expect(l.docs[0].comments!.map((c) => c.by)).toEqual(["Underwriter", "Broker"]);
    expect(runAction(l, { type: "commentDoc", docId: id, text: "  " }, ctx).ok).toBe(false);
    l = run(l, { type: "describeDoc", docId: id, text: "" });
    expect(l.docs[0].description).toBeUndefined();
  });
  it("new = the other side uploaded it and you haven't opened it", async () => {
    const { isNewFor, newCount, seenKey } = await import("./docs");
    let l = byName("Okafor");
    l = run(l, { type: "addDoc", folder: "Assets", name: "From broker", file: file("b.pdf"), as: "broker" });
    const d = l.docs.at(-1)!;
    expect(isNewFor("broker", l.id, d, new Set())).toBe(false);
    expect(isNewFor("uw", l.id, d, new Set())).toBe(true);
    const seenUw = new Set([seenKey("uw", l.id, d)]);
    expect(isNewFor("uw", l.id, d, seenUw)).toBe(false);
    l = run(l, { type: "addDoc", folder: "Assets", name: "x", docId: d.id, file: file("b2.pdf"), as: "broker" });
    expect(isNewFor("uw", l.id, l.docs.at(-1)!, seenUw)).toBe(true); // new version = new again
    // the broker hasn't been touched by the lender on this doc... until the underwriter rejects it
    expect(isNewFor("broker", l.id, l.docs.at(-1)!, new Set())).toBe(false);
    l = run(l, { type: "reviewDoc", docId: d.id, status: "Rejected", reason: "Blurry", as: "uw" });
    expect(isNewFor("broker", l.id, l.docs.at(-1)!, new Set())).toBe(true);
    const seenB = new Set([seenKey("broker", l.id, l.docs.at(-1)!)]);
    l = run(l, { type: "commentDoc", docId: d.id, text: "Rescan please", as: "uw" });
    expect(isNewFor("broker", l.id, l.docs.at(-1)!, seenB)).toBe(true); // new comment flags it again
    expect(newCount("broker", l, new Set())).toBeGreaterThan(0);
  });
});
