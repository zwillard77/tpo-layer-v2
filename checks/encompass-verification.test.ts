/**
 * Keeps the record of Encompass assumptions honest (docs/encompass-verification.md).
 * Every field the sync uses says whether ICE's docs confirm it; "confirmed" needs an ICE source;
 * and every field appears in the write-up Zach reviews.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIELD_MAP } from "../lib/los/encompassFields";

const doc = readFileSync(join(__dirname, "../docs/encompass-verification.md"), "utf8");
const ICE = /^https:\/\/(help|developer)\.icemortgagetechnology\.com\//;

describe("Encompass assumptions are checked against ICE's documentation", () => {
  it("every synced field has a check status", () => {
    expect(FIELD_MAP.filter((f) => !["confirmed", "changed", "open"].includes(f.check?.status))).toEqual([]);
  });
  it("anything marked confirmed or changed names an ICE document that the write-up links to", () => {
    const iceLinks = [...doc.matchAll(/\]\((https?:\/\/[^)]+)\)/g)].map((m) => m[1]).filter((l) => ICE.test(l));
    const unsourced = FIELD_MAP.filter((f) => f.check.status !== "open" && !(f.check.source && iceLinks.some((l) => l.endsWith("/" + f.check.source))));
    expect(unsourced.map((f) => f.id)).toEqual([]);
  });
  it("every synced field appears in the write-up, and the write-up cites only ICE pages", () => {
    expect(FIELD_MAP.filter((f) => !doc.includes(f.id)).map((f) => f.id)).toEqual([]);
    const links = [...doc.matchAll(/\]\((https?:\/\/[^)]+)\)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(5);
    expect(links.filter((l) => !ICE.test(l))).toEqual([]);
  });
  it("the write-up keeps the open questions for Zach", () => {
    expect(doc).toMatch(/## Questions for Zach/);
  });
});
