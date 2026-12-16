import { describe, expect, it } from "vitest";
import { defaultConfig, normalize, treeFromV1 } from "./config";
import { adjustments, capOf, eligibility, lpcPctFor, type Scenario } from "./engine";
import { productById } from "./products";
import {
  ROOT, addCustom, customAt, mapAt, nodeById, overrideCustom, overriddenBelow, pathTo, productsUnder, resolve, scalarAt, setMapKey, setScalar,
  updateCustom, type Tree,
} from "./tree";

const c = defaultConfig(new Date("2026-12-09T12:00:00"));
const T = c.tree;
const s: Scenario = { channel: "Wholesale", purpose: "Purchase", occupancy: "Primary residence", propType: "Single family", units: 1, amount: 300000, value: 400000,
  sales: 400000, subFin: 0, fico: 740, dti: 0.36, state: "IL", fthb: false, ami100: false, escrowWaived: false, areaLimit: 0, fhaAreaLimit: 0, vaEligible: true, usdaEligible: true, lockDays: 30, comp: "LPC" };
const adj = (tree: Tree, pid: string, x: Partial<Scenario> = {}) => adjustments({ ...c, tree }, { ...s, ...x }, productById(pid)!).adj;

describe("the product tree", () => {
  it("is All products → investor → loan type → product, with every product on it once", () => {
    expect(pathTo("prod:F30").map((n) => n.name)).toEqual(["All products", "Ginnie Mae", "FHA", "FHA 30-yr fixed"]);
    expect(productsUnder(ROOT).length).toBe(10);
    expect(productsUnder("inv:ginnie").map((p) => p.id)).toEqual(["F30", "F15", "V30", "V15", "U30"]);
    expect(nodeById("type:Conventional")!.parent).toBe("inv:agency");
  });
});

describe("settings flow down and can be changed lower down", () => {
  it("a setting at the top reaches every product", () => {
    const t = setScalar(T, ROOT, "escrow", -0.5);
    for (const pid of ["C30", "J30", "N30"]) expect(resolve(t, pid).escrow).toBe(-0.5);
  });
  it("the setting nearest the product wins, and says where it came from", () => {
    let t = setScalar(T, ROOT, "priceAdj", 0.125);
    t = setScalar(t, "inv:ginnie", "priceAdj", 0.25);
    t = setScalar(t, "prod:V15", "priceAdj", -0.125);
    expect(resolve(t, "C30").priceAdj).toBe(0.125);
    expect(resolve(t, "F30").priceAdj).toBe(0.25);
    expect(resolve(t, "V15").priceAdj).toBe(-0.125);
    expect(scalarAt(t, "prod:V30", "priceAdj").from).toBe("inv:ginnie");
    expect(overriddenBelow(t, "inv:ginnie", "priceAdj").map((n) => n.id)).toEqual(["prod:V15"]);
    // removing the lower setting lets the higher one flow back down
    expect(resolve(setScalar(t, "prod:V15", "priceAdj", undefined), "V15").priceAdj).toBe(0.25);
  });
  it("keyed settings inherit key by key (a state added lower keeps the states from above)", () => {
    const t = setMapKey(T, "type:FHA", "state", "CA", -0.375);
    const m = mapAt(t, "prod:F30", "state");
    expect(m.CA).toEqual({ v: -0.375, from: "type:FHA" });
    expect(m.TX).toEqual({ v: -0.125, from: ROOT });
    expect(resolve(t, "C30").state.CA).toBeUndefined();
  });
  it("the price engine uses the product's own resolved settings", () => {
    let t = setScalar(T, "inv:agency", "priceAdj", 0.25);
    t = setMapKey(t, "type:Conventional", "cap", "Wholesale", 103);
    t = setScalar(t, "prod:C15", "lpcPct", 1.5);
    expect(adj(t, "C30").find((a) => a.n === "Lender price adjustment")?.v).toBe(0.25);
    expect(adj(t, "F30").find((a) => a.n === "Lender price adjustment")).toBeUndefined();
    expect(capOf({ ...c, tree: t }, s, "C30")).toBe(103);
    expect(capOf({ ...c, tree: t }, s, "F30")).toBe(104.5);
    expect(lpcPctFor({ ...c, tree: t }, "C15", 300000)).toBe(1.5);
    expect(lpcPctFor({ ...c, tree: t }, "C30", 300000)).toBe(2);
  });
  it("eligibility rules flow down: offered, minimum score, maximum LTV", () => {
    let t = setMapKey(T, "inv:jumbo", "offered", "Wholesale", false);
    t = setScalar(t, "type:Conventional", "minFico", 700);
    t = setScalar(t, "prod:C30", "maxLtv", 80);
    const cc = { ...c, tree: t };
    expect(eligibility(cc, s, productById("J30")!).reasons.join()).toMatch(/Not offered to wholesale/);
    expect(eligibility(cc, { ...s, fico: 690 }, productById("C15")!).reasons.join()).toMatch(/700 minimum/);
    expect(eligibility(cc, { ...s, amount: 340000 }, productById("C30")!).reasons.join()).toMatch(/80/);
    expect(eligibility(cc, { ...s, amount: 340000 }, productById("C20")!).ok).toBe(true);
  });
  it("grids sit on the Jumbo and Non-QM branches", () => {
    expect(resolve(T, "J30").grid?.rows[0]).toBe(780);
    expect(resolve(T, "N30").grid?.rows[0]).toBe(760);
    expect(resolve(T, "C30").grid).toBeUndefined();
  });
});

describe("custom adjusters", () => {
  const condo = { id: "CA-1", name: "Condo over 75% LTV", v: -0.25, when: [{ f: "propType" as const, in: ["Condo"] }, { f: "ltv" as const, op: ">" as const, n: 75 }] };
  it("apply only when every condition matches, on every product below where they're added", () => {
    const t = addCustom(T, "inv:agency", condo);
    expect(adj(t, "C30", { propType: "Condo", amount: 320000 }).find((a) => a.n === condo.name)?.v).toBe(-0.25); // 80% LTV
    expect(adj(t, "C30", { propType: "Condo", amount: 280000 }).find((a) => a.n === condo.name)).toBeUndefined(); // 70% LTV
    expect(adj(t, "F30", { propType: "Condo", amount: 320000 }).find((a) => a.n === condo.name)).toBeUndefined(); // not under agency
  });
  it("a lower level can change the amount or turn one off; removing it removes the changes too", () => {
    let t = addCustom(T, ROOT, condo);
    t = overrideCustom(t, "type:Conventional", "CA-1", { v: -0.5 });
    t = overrideCustom(t, "prod:C15", "CA-1", { off: true });
    expect(resolve(t, "C30").custom[0]).toMatchObject({ v: -0.5, from: ROOT, changedAt: "type:Conventional" });
    expect(resolve(t, "C15").custom).toHaveLength(0);
    expect(customAt(t, "prod:C15")[0].off).toBe(true);
    expect(resolve(t, "J30").custom[0].v).toBe(-0.25);
    t = updateCustom(t, ROOT, "CA-1", null);
    expect(resolve(t, "C30").custom).toHaveLength(0);
    expect(t["type:Conventional"]).toBeUndefined();
  });
});

describe("saved settings from before the tree", () => {
  it("move onto the tree without losing anything", () => {
    const old = { v: 1, channel: { Wholesale: 0, "Non-Delegated": -1 }, cap: { Wholesale: 104, "Non-Delegated": 103 }, comp: { lpcPct: 2.25, maxDollars: 20000 },
      state: { CA: -0.5 }, escrow: -0.375, overlay: { C30: { minFico: 700 } }, offered: { N30: { Wholesale: false } }, lock: { days: [15, 30], adj: { 15: 0.25, 30: 0 } } };
    const n = normalize(old, new Date("2026-12-09T12:00:00"));
    expect(n.v).toBe(2);
    expect(resolve(n.tree, "C20")).toMatchObject({ escrow: -0.375, lpcPct: 2.25, lpcMax: 20000, cap: { Wholesale: 104 }, state: { CA: -0.5 } });
    expect(resolve(n.tree, "C30").minFico).toBe(700);
    expect(resolve(n.tree, "N30").offered.Wholesale).toBe(false);
    expect(resolve(n.tree, "C30").lockAdj[15]).toBe(0.25);
    expect(n.lock.days).toEqual([15, 30]);
    expect(treeFromV1({})).toEqual(c.tree);
  });
});
