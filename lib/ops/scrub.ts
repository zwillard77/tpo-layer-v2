/**
 * Removes anything that could be personal data from text before it leaves the app
 * (error reports to Sentry, alert emails, server logs). Belt and braces: the app shouldn't hold
 * full SSNs or account numbers at all, but if one ever slips into an error message, it's masked here.
 */
const SSN = /(?<![\d.])\d{3}[- ]?\d{2}[- ]?\d{4}(?![\d.])/g;     // 123-45-6789 or 123456789
const LONG_DIGITS = /(?<![\d.A-Za-z])\d{8,17}(?![\d.])/g;          // bank, card and loan account lengths
const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

export function scrubText(text: string): string {
  return text.replace(SSN, "[number removed]").replace(LONG_DIGITS, "[number removed]").replace(EMAIL, "$1***@$2");
}

/** Scrubs every string inside an object (for error-report payloads). */
export function scrubDeep<T>(v: T): T {
  if (typeof v === "string") return scrubText(v) as T;
  if (Array.isArray(v)) return v.map(scrubDeep) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubDeep(x)])) as T;
  return v;
}
