/**
 * The value LTV and CLTV are measured against (the "LTV basis"), for standard, renovation and construction loans.
 * Pure, no imports, so the 1003 numbers and the pricing engine share one rule.
 *
 * - Standard purchase: lower of sales price and appraised value. Refinance: appraised value.
 * - Renovation purchase: lower of the "as completed" appraised value and the sales price plus renovation costs.
 *   Renovation refinance: the "as completed" appraised value. (Fannie Mae HomeStyle, Selling Guide B5-3.2.)
 * - Construction-to-permanent purchase: lower of the "as completed" appraised value and the cost to acquire
 *   (lot price plus construction costs). Limited cash-out refinance (borrower already owns the lot): the
 *   "as completed" appraised value. (Fannie Mae Selling Guide B5-3.1-02.)
 */
export type Txn = "Standard" | "Renovation" | "Construction";
export const TXNS: Txn[] = ["Standard", "Renovation", "Construction"];
export const TXN_LABEL: Record<Txn, string> = { Standard: "Standard", Renovation: "Renovation", Construction: "Construction-to-permanent" };

export interface BasisInput {
  purchase: boolean; txn: Txn;
  value: number;  // appraised value; "as completed" value for renovation and construction
  sales: number;  // sales price (purchases)
  reno: number;   // renovation costs (renovation loans)
  lot: number;    // lot price (construction purchases)
  build: number;  // construction costs (construction loans)
}

export function ltvBasis(b: BasisInput): { basis: number; how: string } {
  const lower = (a: number, c: number) => (a > 0 && c > 0 ? Math.min(a, c) : a || c);
  if (b.txn === "Renovation") {
    if (!b.purchase) return { basis: b.value, how: "\"As completed\" appraised value" };
    const cost = b.sales > 0 ? b.sales + Math.max(0, b.reno) : 0;
    return { basis: lower(b.value, cost), how: "Lower of \"as completed\" value and sales price plus renovation" };
  }
  if (b.txn === "Construction") {
    if (!b.purchase) return { basis: b.value, how: "\"As completed\" appraised value (borrower owns the lot)" };
    const cost = b.lot > 0 || b.build > 0 ? Math.max(0, b.lot) + Math.max(0, b.build) : b.sales;
    return { basis: lower(b.value, cost), how: "Lower of \"as completed\" value and lot plus construction cost" };
  }
  if (!b.purchase) return { basis: b.value, how: "Appraised value" };
  return { basis: lower(b.sales, b.value), how: "Lower of price and value" };
}
