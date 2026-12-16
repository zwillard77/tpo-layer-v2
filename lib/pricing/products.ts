/**
 * Products, eligibility rules and the Fannie Mae LLPA matrix.
 *
 * LLPA source: Fannie Mae Loan-Level Price Adjustment Matrix dated 09.09.2026 (Classic FICO grids),
 * checked cell by cell against the published PDF. Costs are in points and are charged against price.
 * Eligibility: agency maximum LTVs plus sample lender overlays (minimum score, maximum DTI).
 */

export type ProductType = "Conventional" | "FHA" | "VA" | "USDA-RD" | "Jumbo" | "Non-QM";
export type LlpaKind = "FNMA" | "GOV" | "JUMBO" | "NQM";
export interface Product { id: string; name: string; type: ProductType; term: number; llpa: LlpaKind; investor: string; par: number }

/** `par` = the rate near par on the default sample rate sheet. */
export const PRODUCTS: Product[] = [
  { id: "C30", name: "Conventional 30-yr fixed", type: "Conventional", term: 30, llpa: "FNMA", investor: "Fannie Mae / Freddie Mac", par: 5.25 },
  { id: "C20", name: "Conventional 20-yr fixed", type: "Conventional", term: 20, llpa: "FNMA", investor: "Fannie Mae / Freddie Mac", par: 5 },
  { id: "C15", name: "Conventional 15-yr fixed", type: "Conventional", term: 15, llpa: "FNMA", investor: "Fannie Mae / Freddie Mac", par: 4.875 },
  { id: "F30", name: "FHA 30-yr fixed", type: "FHA", term: 30, llpa: "GOV", investor: "Ginnie Mae (FHA insured)", par: 5.25 },
  { id: "F15", name: "FHA 15-yr fixed", type: "FHA", term: 15, llpa: "GOV", investor: "Ginnie Mae (FHA insured)", par: 4.875 },
  { id: "V30", name: "VA 30-yr fixed", type: "VA", term: 30, llpa: "GOV", investor: "Ginnie Mae (VA guaranteed)", par: 5.125 },
  { id: "V15", name: "VA 15-yr fixed", type: "VA", term: 15, llpa: "GOV", investor: "Ginnie Mae (VA guaranteed)", par: 4.875 },
  { id: "U30", name: "USDA 30-yr fixed", type: "USDA-RD", term: 30, llpa: "GOV", investor: "Ginnie Mae (USDA guaranteed)", par: 5.25 },
  { id: "J30", name: "Jumbo 30-yr fixed", type: "Jumbo", term: 30, llpa: "JUMBO", investor: "Private investor", par: 5.375 },
  { id: "N30", name: "Non-QM bank statement", type: "Non-QM", term: 30, llpa: "NQM", investor: "Non-QM investor", par: 6.25 },
];
export const productById = (id: string) => PRODUCTS.find((p) => p.id === id);
export const productByName = (name: string) => PRODUCTS.find((p) => p.name === name);

/* ---------- eligibility rules ---------- */
export type Purpose = "Purchase" | "Rate/term refinance" | "Cash-out refinance";
export type Occupancy = "Primary residence" | "Second home" | "Investment property";
export type PropType = "Single family" | "PUD" | "Condo" | "Manufactured";
export const PURPOSES: Purpose[] = ["Purchase", "Rate/term refinance", "Cash-out refinance"];
export const OCCUPANCIES: Occupancy[] = ["Primary residence", "Second home", "Investment property"];
export const PROP_TYPES: PropType[] = ["Single family", "PUD", "Condo", "Manufactured"];

type ByUnits = [number | null, number | null, number | null, number | null];
const L4 = (pu: ByUnits, rt: ByUnits, co: ByUnits): Record<Purpose, ByUnits> => ({ "Purchase": pu, "Rate/term refinance": rt, "Cash-out refinance": co });
const N4: ByUnits = [null, null, null, null];
const ALLPROP: PropType[] = ["Single family", "PUD", "Condo", "Manufactured"];
export interface Rule {
  minFico: number; maxDti: number; minAmt?: number; maxAmt?: number;
  limit?: "conf" | "fha" | "jumbo"; need?: "va" | "usda"; prop: PropType[];
  escrowMaxLtv?: number; noEscrowWaiver?: boolean; cltvFree?: boolean;
  occ: Partial<Record<Occupancy, Record<Purpose, ByUnits>>>; // max LTV % by units 1-4
}
export const RULES: Record<ProductType, Rule> = {
  Conventional: { minFico: 620, maxDti: 0.5, minAmt: 50000, limit: "conf", prop: ALLPROP, escrowMaxLtv: 80,
    occ: { "Primary residence": L4([97, 85, 75, 75], [97, 85, 75, 75], [80, 75, 75, 75]), "Second home": L4([90, null, null, null], [90, null, null, null], [75, null, null, null]),
      "Investment property": L4([85, 75, 75, 75], [75, 75, 75, 75], [75, 70, 70, 70]) } },
  FHA: { minFico: 580, maxDti: 0.5699, minAmt: 50000, limit: "fha", prop: ALLPROP, noEscrowWaiver: true, cltvFree: true,
    occ: { "Primary residence": L4([96.5, 96.5, 96.5, 96.5], [97.75, 97.75, 97.75, 97.75], [80, 80, 80, 80]) } },
  VA: { minFico: 580, maxDti: 0.6, minAmt: 50000, maxAmt: 2000000, need: "va", prop: ALLPROP, noEscrowWaiver: true, cltvFree: true,
    occ: { "Primary residence": L4([100, 100, 100, 100], [100, 100, 100, 100], [90, 90, 90, 90]) } },
  "USDA-RD": { minFico: 640, maxDti: 0.41, minAmt: 50000, need: "usda", prop: ALLPROP, noEscrowWaiver: true, cltvFree: true,
    occ: { "Primary residence": L4([100, null, null, null], [100, null, null, null], N4) } },
  Jumbo: { minFico: 700, maxDti: 0.43, maxAmt: 3000000, limit: "jumbo", prop: ["Single family", "PUD", "Condo"], escrowMaxLtv: 80,
    occ: { "Primary residence": L4([89.99, 80, null, null], [89.99, 80, null, null], [70, 65, null, null]), "Second home": L4([80, null, null, null], [80, null, null, null], [65, null, null, null]),
      "Investment property": L4([70, 65, null, null], [70, 65, null, null], [60, null, null, null]) } },
  "Non-QM": { minFico: 660, maxDti: 0.5, minAmt: 100000, maxAmt: 3000000, prop: ["Single family", "PUD", "Condo"], escrowMaxLtv: 80,
    occ: { "Primary residence": L4([85, 80, 80, 80], [80, 75, 75, 75], [75, 70, 70, 70]), "Second home": L4([80, null, null, null], [75, null, null, null], [70, null, null, null]),
      "Investment property": L4([75, 75, 75, 75], [75, 75, 75, 75], [70, 70, 70, 70]) } },
};

/* ---------- Fannie Mae LLPA matrix, 09.09.2026 (Classic FICO) ---------- */
export const LLPA_SOURCE = "Fannie Mae LLPA Matrix 09.09.2026";
const COLS9 = [30, 60, 70, 75, 80, 85, 90, 95, 1e9];
const COLS9_L = ["≤30%", "30.01–60%", "60.01–70%", "70.01–75%", "75.01–80%", "80.01–85%", "85.01–90%", "90.01–95%", ">95%"];
export const FICO9 = [780, 760, 740, 720, 700, 680, 660, 640, -1e9];
export const FICO9_L = ["≥780", "760–779", "740–759", "720–739", "700–719", "680–699", "660–679", "640–659", "≤639"];
const INV9 = [1.125, 1.125, 1.625, 2.125, 3.375, 4.125, 4.125, 4.125, 4.125];
export type Feature = "condo" | "second" | "invest" | "manuf" | "units" | "hb" | "sub";
export const FEATURE_LABEL: Record<Feature, string> = {
  condo: "Condo", second: "Second home", invest: "Investment property", manuf: "Manufactured home",
  units: "Two- to four-unit property", hb: "High-balance fixed rate", sub: "Subordinate financing",
};
const FEAT9: Record<Feature, number[]> = {
  condo: [0, 0, 0.125, 0.125, 0.75, 0.75, 0.75, 0.75, 0.75], second: INV9, invest: INV9, manuf: Array(9).fill(0.5),
  units: [0, 0, 0.375, 0.375, 0.625, 0.625, 0.625, 0.625, 0.625], hb: [0.5, 0.5, 0.75, 0.75, 1, 1, 1, 1, 1],
  sub: [0.625, 0.625, 0.625, 0.875, 1.125, 1.125, 1.125, 1.875, 1.875],
};
export interface LlpaTable { cols: number[]; labels: string[]; termOver15Only: boolean; grid: number[][]; feat: Record<Feature, number[]> }
export const FNMA: Record<Purpose, LlpaTable> = {
  "Purchase": { cols: COLS9, labels: COLS9_L, termOver15Only: true, feat: FEAT9, grid: [
    [0, 0, 0, 0, 0.375, 0.375, 0.25, 0.25, 0.125], [0, 0, 0, 0.25, 0.625, 0.625, 0.5, 0.5, 0.25], [0, 0, 0.125, 0.375, 0.875, 1, 0.75, 0.625, 0.5],
    [0, 0, 0.25, 0.75, 1.25, 1.25, 1, 0.875, 0.75], [0, 0, 0.375, 0.875, 1.375, 1.5, 1.25, 1.125, 0.875], [0, 0, 0.625, 1.125, 1.75, 1.875, 1.5, 1.375, 1.125],
    [0, 0, 0.75, 1.375, 1.875, 2.125, 1.75, 1.625, 1.25], [0, 0, 1.125, 1.5, 2.25, 2.5, 2, 1.875, 1.5], [0, 0.125, 1.5, 2.125, 2.75, 2.875, 2.625, 2.25, 1.75]] },
  "Rate/term refinance": { cols: COLS9, labels: COLS9_L, termOver15Only: true, feat: FEAT9, grid: [
    [0, 0, 0, 0.125, 0.5, 0.625, 0.5, 0.375, 0.375], [0, 0, 0.125, 0.375, 0.875, 1, 0.75, 0.625, 0.625], [0, 0, 0.25, 0.75, 1.125, 1.375, 1.125, 1, 1],
    [0, 0, 0.5, 1, 1.625, 1.75, 1.5, 1.25, 1.25], [0, 0, 0.625, 1.25, 1.875, 2.125, 1.75, 1.625, 1.625], [0, 0, 0.875, 1.625, 2.25, 2.5, 2.125, 1.75, 1.75],
    [0, 0.125, 1.125, 1.875, 2.5, 3, 2.375, 2.125, 2.125], [0, 0.25, 1.375, 2.125, 2.875, 3.375, 2.875, 2.5, 2.5], [0, 0.375, 1.75, 2.5, 3.5, 3.875, 3.625, 2.5, 2.5]] },
  "Cash-out refinance": { cols: COLS9.slice(0, 5), labels: COLS9_L.slice(0, 5), termOver15Only: false,
    feat: { condo: [0, 0, 0.125, 0.125, 0.75], second: INV9.slice(0, 5), invest: INV9.slice(0, 5), manuf: Array(5).fill(0.5), units: [0, 0, 0.375, 0.375, 0.625],
      hb: [1.25, 1.25, 1.5, 1.5, 1.75], sub: [0.625, 0.625, 0.625, 0.875, 1.125] }, grid: [
      [0.375, 0.375, 0.625, 0.875, 1.375], [0.375, 0.375, 0.875, 1.25, 1.875], [0.375, 0.375, 1, 1.625, 2.375], [0.375, 0.5, 1.375, 2, 2.75], [0.375, 0.5, 1.625, 2.625, 3.25],
      [0.375, 0.625, 2, 2.875, 3.75], [0.375, 0.875, 2.75, 4, 4.75], [0.375, 1.375, 3.125, 4.625, 5.125], [0.375, 1.375, 3.375, 4.875, 5.125]] },
};
