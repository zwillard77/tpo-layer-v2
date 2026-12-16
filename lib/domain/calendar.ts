/**
 * Calendar rules used across the pipeline.
 *
 * Two kinds of business day:
 *  - TRID "specific business day": every day except Sundays and federal legal public holidays
 *    (Saturdays count). Used for disclosure waiting periods.
 *  - Disclosure desk day: Monday to Friday, excluding federal holidays. Used for the lender's
 *    turn times and order cutoffs.
 *
 * All loan dates are stored as "YYYY-MM-DD" strings (the way Encompass date fields come back)
 * and turned into local-midnight Date objects only for the math.
 */

export type ISODate = string; // "YYYY-MM-DD"

const DAY = 864e5;

/**
 * Federal legal public holidays on their actual calendar dates (used for the TRID count).
 * ASSUMPTION FOR ZACH TO CONFIRM: TRID uses the actual date, not the weekday it's observed on.
 * Extend each year (or load from lender settings).
 */
export const HOLIDAYS = new Set<string>([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-04", "2026-09-07",
  "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-05-31", "2027-06-19", "2027-07-04", "2027-09-06",
  "2027-10-11", "2027-11-11", "2027-11-25", "2027-12-25",
]);
/** Weekday the lender's office is closed when a holiday lands on a weekend (disclosure desk count). */
export const OBSERVED = new Set<string>([...HOLIDAYS, "2026-07-03", "2027-06-18", "2027-07-05", "2027-12-24"]);

export const toDate = (s: ISODate): Date => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const ymd = (d: Date): ISODate =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const addDays = (d: Date, n: number): Date => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  x.setHours(0, 0, 0, 0);
  return x;
};
/** Whole days from b to a (a - b). */
export const diff = (a: Date, b: Date): number => Math.round((a.getTime() - b.getTime()) / DAY);

export type DayRule = (d: Date) => boolean;
export const tridBiz: DayRule = (d) => d.getDay() !== 0 && !HOLIDAYS.has(ymd(d));
export const deskBiz: DayRule = (d) => d.getDay() !== 0 && d.getDay() !== 6 && !OBSERVED.has(ymd(d));

export const stepBack = (d: Date, n: number, ok: DayRule): Date => {
  let x = new Date(d);
  while (n > 0) { x = addDays(x, -1); if (ok(x)) n--; }
  return x;
};
export const stepFwd = (d: Date, n: number, ok: DayRule): Date => {
  let x = new Date(d);
  while (n > 0) { x = addDays(x, 1); if (ok(x)) n--; }
  return x;
};
/** Same day if it qualifies, else the nearest earlier day that does. */
export const prevOk = (d: Date, ok: DayRule): Date => { let x = new Date(d); while (!ok(x)) x = addDays(x, -1); return x; };
/** Same day if it qualifies, else the nearest later day that does. */
export const nextOk = (d: Date, ok: DayRule): Date => { let x = new Date(d); while (!ok(x)) x = addDays(x, 1); return x; };
/** Qualifying days after `from`, up to and including `to`. */
export const countBiz = (from: Date, to: Date, ok: DayRule): number => {
  let n = 0, x = new Date(from);
  while (x < to) { x = addDays(x, 1); if (ok(x)) n++; }
  return n;
};

/** "Now" in Central Time: the calendar day plus minutes past midnight. */
export interface Now { day: Date; mins: number }
export function nowCT(at: Date = new Date()): Now {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(at).map((x) => [x.type, x.value]),
  );
  return { day: new Date(+p.year, +p.month - 1, +p.day), mins: (+p.hour % 24) * 60 + +p.minute };
}

/* ---------- display helpers ---------- */
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const fmt = (d?: Date | null) => (d ? `${MON[d.getMonth()]} ${d.getDate()}` : "—");
export const fmtW = (d?: Date | null) => (d ? `${WD[d.getDay()]}, ${MON[d.getMonth()]} ${d.getDate()}` : "—");
export const cutLabel = (m: number) => {
  const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, "0");
  return `${h % 12 || 12}:${mm} ${h < 12 ? "AM" : "PM"} CT`;
};
export const rel = (n: number) =>
  n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 0 ? `in ${n} days` : `${-n} days ago`;
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const money = (n: number) => "$" + n.toLocaleString("en-US");
