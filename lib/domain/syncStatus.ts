/**
 * What the broker sees about a loan's sync with Encompass. Pure: sync state in, words out.
 *
 * Rule: never say "saved" or "synced" until Encompass has accepted the change. While a change is waiting,
 * say so plainly and say why (file in use, Encompass down), and who has the file open when Encompass tells us.
 */
export interface FileLock {
  userName?: string;   // full name of the Encompass user holding the lock, when the API gives it
  userId?: string;
  userType?: string;   // Internal, External, Virtual
  role?: string;       // the holder's Encompass persona, e.g. "Underwriter" (users API with entities=Personas; response field names UNVERIFIED)
  lockType: "exclusive" | "shared";
  restricted?: boolean; // shared lock that blocks some operations (adding/removing borrowers) while open in Encompass desktop
  since?: string;      // ISO timestamp
}

/* ---------- underwriter lockout (PRODUCT RULE 8) ---------- */
/** True when the person holding the Encompass file lock is an underwriter. */
export const isUnderwriterLock = (lock: FileLock | null | undefined) => !!lock && /underwrit/i.test(lock.role ?? "");

/** What the broker sees while an underwriter has the file: no changes of any kind until they release it. */
export function underwriterLockoutMessage(lock: FileLock): string {
  const who = lock.userName ? `${lock.userName} (underwriter)` : "The underwriter";
  return `Locked – ${who} has this file open in Encompass. No changes can be made in TPO Layer until underwriting closes the file and issues a new condition sheet. You can still view everything.`;
}

/** After the underwriter exits the file, it stays locked until underwriting issues a new condition sheet. */
export function awaitingConditionSheetMessage(by?: string): string {
  return `Locked – underwriting is finishing its review${by ? ` (${by} has closed the file in Encompass)` : ""}. Changes open up when the new condition sheet is issued. You can still view everything.`;
}

export type SyncState =
  | { kind: "synced"; at: number }
  | { kind: "sending"; since: number }                                              // change kept in the TPO layer, being sent
  | { kind: "file-in-use"; since: number; lock: FileLock | null; attempts: number; nextTry: number }
  | { kind: "encompass-down"; since: number; attempts: number; nextTry: number }
  | { kind: "refused"; since: number; error: string };                              // Encompass refused for another reason: a person must look

export interface SyncBadge { tone: "ok" | "wait" | "alert"; label: string; detail: string }

const time = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }) + " CT";
const mins = (ms: number) => { const m = Math.max(0, Math.round(ms / 60_000)); return m < 1 ? "less than a minute" : m === 1 ? "1 minute" : `${m} minutes`; };

export function syncBadge(s: SyncState, now: number, alertAfterMins: number): SyncBadge {
  const late = s.kind !== "synced" && now - s.since >= alertAfterMins * 60_000;
  const waited = s.kind === "synced" ? "" : ` Waiting ${mins(now - s.since)}.`;
  switch (s.kind) {
    case "synced":
      return { tone: "ok", label: "Synced to Encompass", detail: `Encompass has every change as of ${time(s.at)}.` };
    case "sending":
      return { tone: late ? "alert" : "wait", label: "Sending to Encompass…", detail: `Your change is in TPO Layer and is on its way to Encompass.${waited}` };
    case "file-in-use": {
      const who = s.lock?.userName ? `${s.lock.userName}${s.lock.userType ? ` (${s.lock.userType.toLowerCase()} user)` : ""} has this loan open in Encompass` : "Someone has this loan open in Encompass";
      const since = s.lock?.since ? ` since ${time(Date.parse(s.lock.since))}` : "";
      return { tone: late ? "alert" : "wait", label: "Waiting to sync – file in use",
        detail: `${who}${since}. Your change is kept in TPO Layer and will be sent automatically when the file is free (next try ${time(s.nextTry)}).${waited}` };
    }
    case "encompass-down":
      return { tone: late ? "alert" : "wait", label: "Waiting to sync – Encompass unavailable",
        detail: `Encompass isn't answering. Your change is kept in TPO Layer and will be sent automatically (next try ${time(s.nextTry)}).${waited}` };
    case "refused":
      return { tone: "alert", label: "Not synced – needs attention", detail: `Encompass refused the change: ${s.error}. It is kept in TPO Layer, and a person needs to review it before it can be sent.` };
  }
}
