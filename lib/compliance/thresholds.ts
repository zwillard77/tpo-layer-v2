/**
 * Regulation Z dollar thresholds (CFPB annual adjustments). 2026 values: Federal Register, Dec. 15, 2025 (2025-22773).
 * The 2027 adjustment hadn't been published as of Dec. 4, 2026; add it here when it is.
 */
export interface RegZThresholds {
  year: number;
  qmPF: { min: number; kind: "pct" | "usd"; v: number }[];   // QM points-and-fees limits, by loan amount (highest tier first)
  hoepaAmt: number; hoepaUsd: number;                         // HOEPA: 5% of loan at or above hoepaAmt, else lesser of 8% or hoepaUsd
  qmSpread: { min: number; v: number }[];                    // General QM first-lien APR-APOR limit by loan amount
}
export const REGZ: Record<number, RegZThresholds> = {
  2026: {
    year: 2026,
    qmPF: [{ min: 137958, kind: "pct", v: 0.03 }, { min: 82775, kind: "usd", v: 4139 }, { min: 27592, kind: "pct", v: 0.05 }, { min: 17245, kind: "usd", v: 1380 }, { min: 0, kind: "pct", v: 0.08 }],
    hoepaAmt: 27592, hoepaUsd: 1380,
    qmSpread: [{ min: 137958, v: 2.25 }, { min: 82775, v: 3.5 }, { min: 0, v: 6.5 }],
  },
};
/** Latest published thresholds on or before `year`. */
export const thresholdsFor = (year: number): RegZThresholds => REGZ[Math.max(...Object.keys(REGZ).map(Number).filter((y) => y <= year))] ?? REGZ[2026];

const money = (n: number) => "$" + n.toLocaleString("en-US");
export function qmPFLimit(t: RegZThresholds, amt: number) {
  const tier = t.qmPF.find((x) => amt >= x.min)!;
  const next = t.qmPF[t.qmPF.indexOf(tier) - 1];
  const range = next ? `loans ${money(tier.min)} to ${money(next.min - 1)}` : `loans ${money(tier.min)} and up`;
  return tier.kind === "pct"
    ? { lim: amt * tier.v, label: `${tier.v * 100}% of the loan amount (${tier.min ? range : `loans under ${money(t.qmPF[t.qmPF.length - 2].min)}`})` }
    : { lim: tier.v, label: `${money(tier.v)} (${range})` };
}
export const hoepaPFLimit = (t: RegZThresholds, amt: number) =>
  amt >= t.hoepaAmt ? { lim: amt * 0.05, label: "5% of the loan amount" } : { lim: Math.min(amt * 0.08, t.hoepaUsd), label: `the lesser of 8% or ${money(t.hoepaUsd)}` };
export const qmSpreadLimit = (t: RegZThresholds, amt: number) => t.qmSpread.find((x) => amt >= x.min)!.v;
