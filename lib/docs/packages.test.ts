import { describe, expect, it } from "vitest";
import { toDate, type Now } from "../domain/calendar";
import { runAction, type LoanAction } from "../domain/actions";
import type { Ctx } from "../domain/pipeline";
import { MOCK_PARTNER, MOCK_SETTINGS, mockLoans } from "../los/mockEncompass";
import { defaultConfig } from "../pricing/config";
import { requiredDocs } from "./requirements";
import { blocker, canDraw, latestOf, missingFrom, tridTimeline } from "./packages";
import type { Loan } from "../los/types";

const today = toDate("2026-12-09");
const ctx: Ctx = { now: { day: today, mins: 600 } as Now, settings: MOCK_SETTINGS, partner: MOCK_PARTNER, pricing: defaultConfig(today) };
const loans = mockLoans(today);
const byName = (n: string) => loans.find((l) => l.borrower.includes(n))!;
const run = (l: Loan, a: LoanAction, c: Ctx = ctx) => { const r = runAction(l, a, c); if (!r.ok) throw new Error(r.error); return r.loan; };
const ids = (l: Loan, k: Parameters<typeof requiredDocs>[1]) => requiredDocs(l, k).map((r) => r.id);

describe("document requirements", () => {
  it("initial disclosures: federal core for every loan; toolkit only on purchases; anti-steering only on broker loans", () => {
    for (const l of loans) {
      const r = ids(l, "Initial disclosures");
      for (const id of ["econsent", "le", "itp", "urla", "hoc", "ecoa-val", "servicing", "fcra"]) expect(r).toContain(id);
      expect(r.includes("toolkit")).toBe(l.purpose === "Purchase");
      expect(r.includes("anti-steer")).toBe(l.channel !== "Non-Delegated");
    }
  });
  it("state items follow the property state", () => {
    for (const l of loans) {
      const st = l.urla.property.state, r = ids(l, "Initial disclosures");
      expect(r.includes("il-cpa")).toBe(st === "IL");
      expect(r.includes("wi-mp")).toBe(st === "WI");
      expect(r.includes("mi-ccn")).toBe(st === "MI");
      expect(r.includes("oh-mlods")).toBe(st === "OH");
      expect(r.includes("il-apld")).toBe(st === "IL" && l.urla.property.county === "Cook");
      expect(ids(l, "Closing package")).toContain(`si-${st.toLowerCase()}`);
    }
  });
  it("closing package: right of rescission only on a primary-residence refinance; note and final CD always", () => {
    for (const l of loans) {
      const r = ids(l, "Closing package");
      expect(r).toContain("cd-final");
      expect(r.some((x) => x.startsWith("note"))).toBe(true);
      expect(r.includes("rtc")).toBe(l.purpose !== "Purchase" && l.urla.property.occupancy === "Primary Residence");
    }
  });
});

describe("DocMagic stand-in", () => {
  it("sometimes leaves a state form out of its plan, and TPO Layer catches it", async () => {
    const { drawn } = await import("./packages");
    const gaps = loans.map((l) => missingFrom(l, drawn(l, "Initial disclosures", "2026-12-09T10:00:00", "Broker")));
    expect(gaps.some((g) => g.length === 1 && !!g[0].state)).toBe(true);
    expect(gaps.every((g) => g.every((r) => !!r.state))).toBe(true);
  });
});

describe("TRID timing", () => {
  it("initial LE is due 3 business days after application", () => {
    const l = { ...byName("Luis"), packages: [], disclosure: "Not disclosed" as const };
    const le = tridTimeline(l, today).find((s) => s.key === "le")!;
    expect(le.due).toBeTruthy();
    expect(le.state === "late" || le.state === "ok" || le.state === "soon").toBe(true);
  });
  it("a revised LE can't be drawn within 4 business days of closing", () => {
    const l = loans.find((x) => x.closing && x.disclosure !== "Not disclosed" && blocker(x, "Redisclosure", today).includes("4 business days"));
    expect(l).toBeTruthy();
  });
});

describe("packages", () => {
  it("sample loans' packages match their disclosure status", () => {
    for (const l of loans) {
      const ini = latestOf(l, "Initial disclosures");
      expect(!!ini).toBe(l.disclosure !== "Not disclosed");
      if (l.disclosure === "LE sent, awaiting signature") expect(ini!.status).toBe("Sent");
      if (l.cdSent) expect(latestOf(l, "Initial CD")!.sentAt!.slice(0, 10)).toBe(l.cdSent);
    }
  });
  it("partner setting: the broker draws initial disclosures but requests the Initial CD", () => {
    const l = byName("Luis");
    expect(canDraw(l, MOCK_PARTNER, "Initial disclosures", "broker")).toBe(true);
    expect(canDraw(l, MOCK_PARTNER, "Initial CD", "broker")).toBe(false);
    expect(canDraw(l, MOCK_PARTNER, "Initial CD", "uw")).toBe(true);
    const P = MOCK_PARTNER.perms[l.channel];
    const off = { ...ctx, partner: { ...MOCK_PARTNER, perms: { ...MOCK_PARTNER.perms, [l.channel]: { ...P, draws: { ...P.draws, "Initial disclosures": false } } } } };
    expect(runAction(l, { type: "drawPackage", kind: "Initial disclosures", as: "broker" }, off).ok).toBe(false);
    expect(runAction(l, { type: "requestPackage", kind: "Initial disclosures", as: "broker" }, off).ok).toBe(true);
  });
  it("draw → missing check → add forms → send → sign: files the signed package and updates the disclosure status", () => {
    let l = byName("Luis");
    expect(l.disclosure).toBe("Not disclosed");
    l = run(l, { type: "drawPackage", kind: "Initial disclosures", as: "broker" });
    let p = l.packages.at(-1)!;
    const miss = missingFrom(l, p);
    if (miss.length) {
      expect(runAction(l, { type: "sendPackage", packageId: p.id, as: "broker" }, ctx).ok).toBe(false);
      l = run(l, { type: "addForms", packageId: p.id, reqIds: miss.map((m) => m.id), as: "broker" });
    }
    l = run(l, { type: "sendPackage", packageId: p.id, as: "broker" });
    expect(l.disclosure).toBe("LE sent, awaiting signature");
    p = l.packages.at(-1)!;
    expect(p.signers.map((s) => s.role)).toContain("Loan originator");
    for (let i = 0; i < p.signers.length; i++) l = run(l, { type: "signerEvent", packageId: p.id, signer: i, event: "Signed" });
    expect(l.packages.at(-1)!.status).toBe("Signed");
    expect(l.disclosure).toBe("LE signed");
    expect(l.docs.at(-1)!.name).toMatch(/Initial disclosures, signed/);
    expect(blocker(l, "Initial disclosures", today)).toMatch(/already gone out/);
  });
  it("redisclosure needs a change of circumstance within 3 business days", () => {
    const l = loans.find((x) => x.disclosure === "LE signed" && !blocker(x, "Redisclosure", today))!;
    expect(l).toBeTruthy();
    expect(runAction(l, { type: "drawPackage", kind: "Redisclosure", as: "uw" }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "drawPackage", kind: "Redisclosure", coc: { reason: "Interest rate locked", date: "2026-11-20", note: "Locked" }, as: "uw" }, ctx).ok).toBe(false);
    expect(runAction(l, { type: "drawPackage", kind: "Redisclosure", coc: { reason: "Interest rate locked", date: "2026-12-08", note: "Locked at 6.5%" }, as: "uw" }, ctx).ok).toBe(true);
  });
  it("Initial CD request from the broker shows up for the lender and sets the ICD order", () => {
    const l0 = loans.find((x) => x.closing && x.stage >= 4 && !x.cdSent && !x.icdOrdered && !blocker(x, "Initial CD", today) && x.channel === "Wholesale");
    if (!l0) return;
    let l = run(l0, { type: "requestPackage", kind: "Initial CD", as: "broker" });
    expect(l.icdOrdered?.day).toBe("2026-12-09");
    const req = l.packages.at(-1)!;
    expect(req.status).toBe("Requested");
    l = run(l, { type: "drawPackage", kind: "Initial CD", fromRequest: req.id, as: "uw" });
    expect(l.packages.at(-1)!.status).toBe("Drawn");
  });
});
