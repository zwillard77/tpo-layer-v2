# Loan chat
Status: READY (Zach answered the questions on 2026-12-16)
Slug: loan-chat   Branch: feature/loan-chat

## What it does (plain English)
Every loan gets a Chat tab that looks like a text-message conversation. Brokers and processors ask questions; underwriters, account executives, lender ops (disclosure desk, closers, funders) and the lock desk answer. Messages about a specific condition carry a condition tag, show in the chat, and still appear on that condition. Unread messages are flagged on the loan's Chat tab and on its pipeline row.

## Who uses it
Partner side: broker, partner processor. Lender side: underwriter, account executive, lender ops, lock desk. Wholesale and Non-Delegated.

## Decisions (Zach, 2026-12-16)
- The chat stays open during an underwriter lockout (rule 8 updated: chat is not a change to the loan).
- One conversation: condition messages appear in the loan chat tagged with the condition, and still on the condition.
- Underwriters, AEs, lender ops and the lock desk can all reply.
- Messages are copied to the loan's Encompass conversation log (record retention). Where the API keeps it: UNVERIFIED.
- Withdrawn, denied or cancelled loans: chat open 30 days after the status, then read-only.

## Acceptance criteria
AC1. A loan has a Chat tab showing every message oldest-first as chat bubbles: the viewer's side on the right, the other side on the left, each with name, role and time.
AC2. A broker or processor can post a message to the whole loan, or tag it to a condition.
AC3. A message tagged to a condition appears on that condition too, and existing condition messages appear in the chat with their condition named.
AC4. An underwriter, account executive, lender ops user or lock desk user can reply; replies show on the partner's side as from the lender.
AC5. Empty messages, messages over 1,000 characters, and messages containing a full SSN or a full account number are refused with a plain explanation (last 4 digits only).
AC6. Unread count: messages from the other side that the viewer hasn't seen show as a count on the Chat tab and the pipeline row, and clear when the chat is opened.
AC7. Posting works while an underwriter has the file locked in Encompass, and doesn't need or take a section hold (two people can chat at once).
AC8. Every message is recorded in the audit log (who, what, when).
AC10. Every message (condition-tagged and lender replies included) is copied once to the loan's Encompass conversation log through the normal sync; if the file is locked in Encompass the copy waits and retries like any change. (Zach, 2026-12-16)
AC9. Withdrawn, denied or cancelled loans: the chat stays open for 30 calendar days from the status date (through day 30), then is read-only with an explanation. Every other change on those loans stays refused. (Zach, 2026-12-16)

## Tests that prove it
| AC | Test | Kind |
|---|---|---|
| AC1, AC3 | `lib/domain/chat.test.ts`: thread merges loan and condition messages in time order with sides and tags | rule test |
| AC2, AC3, AC4, AC5, AC9 | `lib/domain/chat.test.ts`: posting rules | rule test |
| AC6 | `lib/domain/chat.test.ts`: unread counts per side | rule test |
| AC7, AC8, AC10 | `checks/loan-chat.test.ts`: chat during lockout, no section hold, audit, copied to the Encompass conversation log | product check |
| AC1, AC2, AC4, AC6 | `e2e/loan-chat.spec.ts`: broker asks, viewer switches to underwriter, sees unread, replies; broker sees reply | browser walk-through |

## Product and safety rules touched
- Rule 1: messages never change a condition's status, never submit anything.
- Rule 7: chat is exempt from section holds.
- Rule 8: chat is exempt from the underwriter lockout (Zach-approved change).
- Safety: refuse full SSNs and account numbers in chat; nothing from chat goes into alerts or error reports.

## Compliance notes for the reviewer
Chat is part of the loan file's communication record (retention). No borrower-facing content. PII guard on input.

## Out of scope / Later
Email or text notifications of new messages; attachments in chat; @mentions; bringing notes typed directly into Encompass's conversation log back into the chat; read receipts per person (today "read" is per browser).

## Questions for Zach
None blocking. (Answered: closed-out loans keep the chat open 30 days.) (Answered: copy every message to the Encompass conversation log.)
