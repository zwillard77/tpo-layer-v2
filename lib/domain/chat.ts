/**
 * Loan chat: a text-message style conversation on each loan between the partner (broker, processor)
 * and the lender (underwriter, account executive, lender ops, lock desk). Pure rules; the screen is
 * app/pipeline/LoanChat.tsx and posting goes through the "chat" action in actions.ts.
 *
 * One conversation per loan: general messages live in loan.chat, and messages about a condition live on
 * that condition (so they still show there) and appear in the chat tagged with the condition.
 * Chat is not a change to the loan file: it stays open during an underwriter lockout and needs no section hold.
 * Every message is copied to the loan's Encompass conversation log through the normal sync (Zach, 2026-12-16).
 * Withdrawn, denied or cancelled loans: the chat stays open for 30 calendar days from the status date, then is
 * read-only (Zach, 2026-12-16). Every other change on those loans stays refused.
 */
import type { Loan, Message } from "../los/types";
import { addDays, diff, fmt, toDate, ymd } from "./calendar";
import { closedOut } from "./stages";

export type ChatSide = "partner" | "lender";
export const CHAT_ROLES = {
  partner: ["Broker", "Processor"],
  lender: ["Underwriter", "Account executive", "Lender ops", "Lock desk"],
} as const;
export type ChatRole = (typeof CHAT_ROLES)["partner"][number] | (typeof CHAT_ROLES)["lender"][number];
export const isChatRole = (r: string): r is ChatRole => ([...CHAT_ROLES.partner, ...CHAT_ROLES.lender] as string[]).includes(r);
export const MAX_CHAT = 1000;

/** Which side wrote a message. Older condition messages have no role: "Underwriter" was the lender, "You" the partner. */
export function sideOf(m: Pick<Message, "from" | "role">): ChatSide {
  if (m.role) return (CHAT_ROLES.lender as readonly string[]).includes(m.role) ? "lender" : "partner";
  return m.from === "Underwriter" ? "lender" : "partner";
}

export interface ChatItem { key: string; at: string; from: string; role: string; side: ChatSide; text: string; condId?: string; condText?: string }

/** The whole conversation, oldest first: loan messages plus every condition's messages, tagged with the condition. */
export function chatThread(l: Loan): ChatItem[] {
  const items: ChatItem[] = [];
  (l.chat ?? []).forEach((m, i) => items.push({ key: `loan-${i}`, at: m.at, from: m.from, role: m.role ?? (sideOf(m) === "lender" ? "Underwriter" : "Broker"), side: sideOf(m), text: m.text }));
  for (const c of l.conditions) c.messages.forEach((m, i) => items.push({
    key: `${c.id}-${i}`, at: m.at, from: m.from === "You" ? "Broker" : m.from, role: m.role ?? (sideOf(m) === "lender" ? "Underwriter" : "Broker"),
    side: sideOf(m), text: m.text, condId: c.id, condText: c.text,
  }));
  return items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** The key that marks one message as seen by a viewer (kept with the viewer's other "seen" flags). */
export const chatKey = (loanId: string, m: ChatItem) => `chat:${loanId}:${m.key}`;
/** Messages from the other side this viewer hasn't seen yet. */
export const unreadCount = (loanId: string, thread: ChatItem[], viewer: ChatSide, seen: ReadonlySet<string>) =>
  thread.filter((m) => m.side !== viewer && !seen.has(chatKey(loanId, m))).length;

const FULL_SSN = /(?<![\d.])\d{3}[- ]?\d{2}[- ]?\d{4}(?![\d.])/;
const FULL_ACCOUNT = /(?<![\d.])\d{12,17}(?![\d.])/;
/** Why a message can't be posted, or null. Full SSNs and account numbers never go in chat. */
export function chatProblem(text: string): string | null {
  const t = text.trim();
  if (!t) return "Type a message first.";
  if (t.length > MAX_CHAT) return `Keep messages under ${MAX_CHAT} characters.`;
  if (FULL_SSN.test(t.replace(/\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}/g, ""))) return "For security, don't put a full Social Security number in chat. Use the last 4 digits.";
  if (FULL_ACCOUNT.test(t)) return "For security, don't put a full account number in chat. Use the last 4 digits.";
  return null;
}

/* ---------- closed-out loans ---------- */
export const CLOSED_CHAT_DAYS = 30;

/** For a withdrawn, denied or cancelled loan: the last day ("YYYY-MM-DD") its chat stays open. Null for any other loan. */
export function chatOpenThrough(l: Loan): string | null {
  return closedOut(l) ? ymd(addDays(toDate(l.side!.date), CLOSED_CHAT_DAYS)) : null;
}

/** Why the chat of a closed-out loan is read-only on `today`, or null if it's still open (or the loan isn't closed out). */
export function chatClosedReason(l: Loan, today: Date): string | null {
  const through = chatOpenThrough(l);
  if (!through || diff(today, toDate(through)) <= 0) return null;
  return `This loan was ${l.side!.type.toLowerCase()} on ${fmt(toDate(l.side!.date))}. Its chat stayed open for ${CLOSED_CHAT_DAYS} days and is now read-only.`;
}

/** A chat message as it is copied to the Encompass conversation log. */
export const toLogEntry = (m: ChatItem) => ({ key: m.key, at: m.at, from: m.from, role: m.role, text: m.text, ...(m.condText ? { about: `Condition: ${m.condText}` } : {}) });
