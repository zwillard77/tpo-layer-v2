/**
 * The Encompass connector: the ONLY door between the TPO layer and Encompass.
 *
 * The TPO layer is the system of record (see docs/data-model.md). It keeps its own copy of every loan
 * and uses this connector only to (1) send its changes to Encompass and (2) read changes lender staff
 * made inside Encompass. Nothing else in the app may call Encompass, directly or indirectly.
 *
 * Swapping systems means writing one new file that implements this interface and selecting it with
 * ENCOMPASS_CONNECTOR. Today the only connector is "mock" (in memory, never leaves the computer).
 * A future "ice-sandbox" connector would call the ICE Encompass Developer Connect sandbox, with
 * credentials from environment variables only, and needs Zach's approval first.
 */
import type { CondStatus, Urla } from "../types";
import type { FileLock } from "../../domain/syncStatus";
export type { FileLock };

/**
 * One entry in the loan's Encompass conversation log: a copy of a TPO Layer chat message.
 * Confirmed (ICE docs, 2026-12-17): PATCH /encompass/v3/loans/{loanId}/conversationlogs?action=add with name, company, email,
 * phone, comments. Encompass sets the entry's date itself, so the real connector puts the chat time and sender in `comments`,
 * and there is no field for our key: TPO Layer tracks what it copied (baseline.chatSent).
 */
export interface EncLogEntry { key: string; at: string; from: string; role: string; text: string; about?: string }

/** A condition as Encompass holds it. */
export interface EncCondition { id: string; status: CondStatus; docs: string[]; reason?: string }

/** Encompass's current version of one loan, as the connector returns it. Field IDs: see ../encompassFields.ts (UNVERIFIED). */
export interface EncompassSnapshot {
  loanId: string;
  version: number;                 // goes up every time the loan changes in Encompass
  fields: Record<string, string>;  // Encompass field ID -> value
  urla: Urla;
  conditions: EncCondition[];
  /** Copies of TPO Layer chat messages (Zach, 2026-12-16: chat is copied to the Encompass conversation log). */
  conversationLog?: EncLogEntry[];
  /**
   * The latest underwriting condition sheet. A new id = a new sheet was issued. UNVERIFIED: best candidate is the
   * Enhanced Conditions "publishConditions" webhook event (ICE docs, 2026-12-17); needs a sandbox test and the lender's process.
   */
  conditionSheet?: { id: string; issuedAt: string; by?: string };
}

/** One entry in Encompass's change feed (like a webhook event). */
export interface EncompassChange { version: number; loanId: string; source: "Encompass user" | "TPO layer"; changed: string[]; by?: string /* Encompass user's name, when the API gives it */ }

/** What the TPO layer sends to Encompass for one loan. Only what changed. */
export interface EncompassUpdate { fields?: Record<string, string>; urla?: Urla; conditions?: EncCondition[]; conversationLog?: EncLogEntry[] /* new entries to add */ }

export interface EncompassConnector {
  readonly name: string;
  getLoan(loanId: string): Promise<EncompassSnapshot | null>;
  /** Changes after `cursor`, and the cursor to use next time. */
  changesSince(cursor: number): Promise<{ changes: EncompassChange[]; cursor: number }>;
  /**
   * Send TPO-layer changes. Throws EncompassFileLocked when someone has the loan file locked in Encompass,
   * and EncompassUnavailable when Encompass can't be reached. Never retries by itself; the sync engine does.
   */
  pushUpdate(loanId: string, update: EncompassUpdate): Promise<{ version: number }>;
  /** True when this connector can say who holds a file lock (the Encompass Resource Lock API gives user name, type and lock time). */
  readonly supportsLockInfo: boolean;
  /**
   * Who has the loan file locked right now, or null. Read-only: looking never changes the lock.
   * Must include the holder's role (Encompass persona) when it can, because an underwriter's lock locks the
   * whole file in the TPO layer (product rule 8). Confirmed path (ICE docs, 2026-12-17): list the loan's locks with
   * GET /encompass/v3/resourceLocks?resourceType=loan&resourceId={loanGuid}, then the holder's personas with
   * GET /encompass/v3/users/{userId}?entities=Personas. Response field names are UNVERIFIED until a sandbox test.
   */
  getFileLock(loanId: string): Promise<FileLock | null>;
  // There is deliberately NO unlock, release or force-release method. The TPO layer never takes a lock away from an Encompass user.
}

/** Encompass refused a write because the loan file is locked by someone else. The change waits in the TPO layer and retries. */
export class EncompassFileLocked extends Error {
  constructor(public lock: FileLock | null) {
    super(lock?.userName ? `Loan file is in use by ${lock.userName}` : "Loan file is in use in Encompass");
    this.name = "EncompassFileLocked";
  }
}

/** Encompass is down, slow or refusing calls. The TPO layer keeps working and retries later. */
export class EncompassUnavailable extends Error {
  constructor(message = "Encompass is not reachable right now") { super(message); this.name = "EncompassUnavailable"; }
}
