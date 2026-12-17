# TPO Layer data model

**Status:** draft for Zach's review · **Applies to:** sandbox today, Supabase + real Encompass later

## The big idea
**The TPO layer is the system of record.** It keeps its own complete copy of every loan, and every change a broker or processor makes is saved there first. Encompass is the lender's system it stays in step with, through one plug-in **connector**.

Why: brokers never lose work when Encompass is locked or down; the portal stays fast because it reads its own copy; and swapping or upgrading the Encompass link touches one file, not the whole app.

```mermaid
flowchart LR
  B[Broker / processor<br>screens] -->|actions| R[Business rules<br>lib/domain]
  R --> S[(TPO store<br>system of record<br>lib/los/store.ts)]
  S <--> E[Sync engine<br>lib/los/sync.ts]
  E <-->|the only door| C[Encompass connector<br>lib/los/connector]
  C <--> M[Mock Encompass today<br>ICE sandbox later]
```

## What is stored

### 1. Loan (the master record)
One record per loan, shaped like `Loan` in `lib/los/types.ts`. Grouped the way a processor thinks about a file:

| Part | What it holds |
|---|---|
| Identity | Loan number (sandbox: `SBX-…`), channel (Wholesale / Non-Delegated), purpose, program, loan officer. *Later: the Encompass loan GUID, set when the loan is created in Encompass.* |
| Loan terms | Loan amount, note rate, product, lock (rate, days, price snapshot, extensions) |
| Status and dates | TPO stage (mapped from Encompass milestones), date entered each stage, closing date, lock expiration, appraisal dates, ICD order and CD sent dates, side status (withdrawn, denied, NOI) |
| 1003 | Every URLA field (`checks/urla-fields.csv`) |
| Conditions | Each condition: group (PTD/PTF/PTP), text, status (Outstanding → Uploaded → Submitted → Under review → Cleared / Rejected), files, rejection reason, messages |
| Documents | eFolder-style documents with versions, reviews and comments |
| Credit, AUS, income | Credit reports, DU/LPA runs, the latest income calculator run and its redacted PDF |
| Fees and packages | Fees with LE baseline amounts and tolerances, SmartFees quotes, DocMagic packages and signers |
| Activity | Who did what, when |

### 2. Sync record (one per loan, `lib/los/store.ts`)
| Field | Meaning |
|---|---|
| Baseline | The values both sides agreed on at the last successful sync (what Encompass had). Comparing the loan, the baseline and Encompass shows who changed what. |
| Encompass version | Encompass's version number of the loan at the last sync |
| Sync state | `synced` · `sending` · `file-in-use` (with who has it, when the API says) · `encompass-down` · `refused` (needs a person) |
| Waiting since / attempts / next try | When the oldest unsent change was made, how many tries so far, and when the next automatic retry is |

### 3. Conflict log
When the same field changed in both places before they synced: loan, field, both values, which side was kept, when. For lender review.

### 4. Section holds (section-level editing)
Who is working in which section of which loan: loan, section (each 1003 section, Conditions, Pricing and lock, Fees, Documents, Credit, AUS, Income calculator, Doc packages, Initial CD), person, role, since, last activity. One holder per section; holds end when the person leaves or after 15 idle minutes (a setting).

### 5. Settings (already in the app)
Lender settings (ICD turn time, cutoffs, alerts), partner setup (which DocMagic packages the partner draws per channel, fee-quote access), pricing configuration.

## Who wins when both sides change the same field
The owner's value is kept and the conflict is logged. If the TPO layer wins, its value is sent back to Encompass so both match again. **Please review this table.**

| Data | Owner | Why |
|---|---|---|
| 1003 (all fields) | TPO layer | The partner enters it |
| Base loan amount (1109) | TPO layer | The broker structures and prices the loan |
| Total loan amount (2) | Encompass | Encompass calculates it (base + financed MIP / funding fee / guarantee fee). TPO Layer reads it, never sends it, and shows its own estimate while it updates (Zach, 2026-12-17) |
| Note rate (3*) | TPO layer | Comes from the broker's pricing and lock |
| Closing date → Estimated Closing Date (763) | TPO layer | The broker schedules closing; the actual Closing Date (748) stays Encompass's (Zach, 2026-12-17) |
| Lock expiration (762*) | Encompass | Lock desk decision |
| Loan status / milestone | Encompass | Lender workflow |
| Condition submitted | TPO layer | Only the partner submits |
| Condition under review / cleared / rejected | Encompass | Underwriter decision |
| Loan chat messages | TPO layer | Posted in TPO Layer; each one copied (one way) to the loan's Encompass conversation log for the record |

\* Encompass field IDs are UNVERIFIED until checked against ICE's documentation.

## How a change flows

**Broker or processor changes something**
0. From the moment an **underwriter** opens (claims) the file in Encompass, every change is refused outright, not queued: "Locked – <name> (underwriter) has this file open in Encompass." It opens back up only when the underwriter has exited **and** a new condition sheet has been issued since the claim. In between, brokers see "underwriting is finishing its review." Anyone else's lock only makes changes wait (step 5). The lockout stays on if Encompass stops answering. The store keeps the last known lock, the latest condition sheet, and when and by whom the underwriter claimed the file.
1. They must hold that section; otherwise they're told who does.
2. The business rules check it (e.g., you can't submit with nothing uploaded).
3. It's saved in the TPO store. **That's the moment the work is safe.**
4. The sync engine sends it to Encompass through the connector.
5. If the file is locked or Encompass is down, the change waits. The broker sees "Waiting to sync – file in use" (and who has it, when Encompass says), and it's retried automatically: after 1, 2, 5, 10, then every 15 minutes. After 30 minutes unsynced it becomes an alert. It only says "Synced to Encompass" once Encompass accepts it. **The TPO layer never unlocks or force-releases an Encompass file.**

**Lender staff change something in Encompass**
1. The sync engine reads Encompass's change feed (every minute, or on a webhook later).
2. It merges each changed loan using the baseline, so it can tell a lender change from a broker change.
3. A broker's upload that is waiting to be submitted is never wiped out by an Encompass update.

**Loan chat:** every message is saved in TPO Layer and copied once to the loan's Encompass conversation log (where the API keeps it: UNVERIFIED). If the file is locked in Encompass, the copy waits and retries like any other change. Notes typed straight into Encompass's conversation log don't come back into the chat yet.

**Conditions:** uploading isn't a submission, so uploads aren't sent to Encompass as submitted conditions. The condition goes to Encompass when the partner presses Submit.

## What's built now and what comes later
| Now (sandbox) | Later |
|---|---|
| In-memory store (`createMemoryStore`) | Supabase tables, behind the same `TpoStore` interface |
| Mock Encompass with file locks and an outage switch | ICE Encompass sandbox connector (needs Zach's approval and sandbox credentials) |
| Sync engine and section holds, proven by tests in `checks/` | Wired into the screens: sync badge, alert list, section holds on screen, a timer running `tick()` |
| Screens still save in the tester's browser (`browserMock.ts`) | Screens read and write the TPO store through the sync engine |

Suggested Supabase tables when we get there: `loans` (loan number, data, updated), `loan_sync` (baseline, Encompass version, state, waiting since, attempts, next try, lock holder), `sync_conflicts`, `section_holds` (one row per loan + section), `activity`.

## Open questions for Zach
1. Is the field-ownership table right? For example, should the lender or the broker own the closing date and the loan amount after approval?
2. How long before an unsynced change raises an alert (now 30 minutes), and who should get it: the broker, the AE, the processor, or a lender ops queue?
3. Section idle timeout: is 15 minutes right? Should a lender admin be able to take over a TPO-layer section hold? (Encompass locks are never touched either way.)
4. Should uploaded-but-not-submitted documents go to the Encompass eFolder right away, so the lender can see them, or only on Submit (current design)?
5. Underwriter lockout: Encompass's lock record gives a name and user type but not a role, so the real connector must look up the holder's Encompass persona ("Underwriter"). Confirm that persona name, and whether other roles (e.g. UW managers, closers) should lock the file too. While the lockout is on, should brokers still be allowed to send messages to the underwriter? Where does Encompass record a newly issued condition sheet (a document in the eFolder, a field, a log entry)? If the underwriter exits without issuing a new sheet (e.g. suspends the file), should it stay locked, unlock after some time, or raise an alert? Should changes queued *before* the underwriter claimed the file be sent to Encompass after they exit but before the new sheet (current design: yes)?
6. When the lender adds a new condition in Encompass, it should appear in the TPO layer. That isn't modeled yet, and neither is a loan created directly in Encompass. Confirm both are wanted.
