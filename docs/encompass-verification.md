# Encompass assumptions: checked against ICE's documentation

**Checked:** 2026-12-17, against ICE's public Developer Connect API reference and ICE's help library.
**Not yet possible:** checking against a live Encompass. The public reference pages show endpoints and parameters but not response field names or allowed values; those need an Encompass sandbox (credentials + Zach's approval).

Status key: **Confirmed** = ICE's own docs say so · **Changed** = the docs show a better way than we assumed · **Open** = can't be confirmed without a sandbox or a decision from Zach.

## Loan fields

| TPO Layer value | Field we use | Status | What ICE's docs say | Source |
|---|---|---|---|---|
| Loan number | 364 | **Confirmed** | "Loan Number – 364" | [ICE Investor Connect required fields](https://help.icemortgagetechnology.com/documentation/investor-connect/documents/guides-and-manuals/ICJPMCAdd.pdf) |
| Borrower first / last name | 4000 / 4002 | **Confirmed** | "borrower's first and last name (4000, 4002)" | [ICE NMLS Call Report guide](https://help.icemortgagetechnology.com/DocumentationLibrary/360/NMLS.pdf) |
| Channel | 2626 | **Confirmed** | "2626 (Loan Channel)" | [Encompass 15.1 release notes](https://help.icemortgagetechnology.com/DocumentationLibrary/360/RelNotesBroker-151.pdf) |
| Loan purpose | 19 | **Confirmed** | "ICE Loan Purpose – 19" | [ICE Investor Connect required fields](https://help.icemortgagetechnology.com/documentation/investor-connect/documents/guides-and-manuals/ICJPMCAdd.pdf) |
| Note rate | 3 | **Confirmed** | "Interest Rate – 3"; "Note Rate (field ID 3)" | same, and [ECS release notes](https://help.icemortgagetechnology.com/mavent/releasenotes/2014/ecs/Archived/RelNotes-ECS-Sept182014.pdf) |
| Base loan amount | 1109 | **Confirmed** | 1109 is the base / "Borrower Requested Loan Amount". Synced both ways; TPO Layer owns it. | [Encompass 14.2 release notes](https://help.icemortgagetechnology.com/DocumentationLibrary/360/ArchivedReleaseNotes/RelNotesBanker-142.pdf), [19.1 release notes](https://help.icemortgagetechnology.com/documentation/encompass/documents/release-notes/19-1-MR-Banker.pdf) |
| Total loan amount | 2 | **Confirmed** | ICE calls field 2 the "Note Amount"/Total Loan Amount: base plus financed MI, FHA UFMIP, VA funding fee or USDA guarantee fee. **Decision (Zach, 2026-12-17): Encompass calculates it; TPO Layer reads it and never sends it.** Whether Encompass lets someone override it by hand needs a sandbox test. | [ICE Investor Connect required fields](https://help.icemortgagetechnology.com/documentation/investor-connect/documents/guides-and-manuals/ICJPMCAdd.pdf) |
| Closing date | 763 | **Confirmed** | **Decision (Zach, 2026-12-17): the broker's scheduled closing syncs to Estimated Closing Date (763).** The actual Closing Date (748) is Encompass's and isn't synced. | [Encompass 14.2.0.4 release notes](https://help.icemortgagetechnology.com/DocumentationLibrary/360/ArchivedReleaseNotes/RelNotesBanker-14204.pdf) |
| Lock expiration | 762 | **Confirmed** | "Lock Expires (field ID 762)"; related: Lock Date 761, Lock # of Days 432 | [Encompass 15.1 release notes](https://help.icemortgagetechnology.com/DocumentationLibrary/360/RelNotesBanker-151.pdf) |
| Loan status / milestone | "Log.MS.CurrentMilestone" | **Changed** | Not found in ICE's docs as a field. Milestones are read through the Milestones API (`GET /encompass/v1/loans/{id}/milestones`), and **milestone names are set by each lender's Encompass admin**, so the milestone → TPO stage mapping must be a per-lender setting, not built in. | [Get All Milestones](https://developer.icemortgagetechnology.com/developer-connect/reference/get-all-milestones), [Configurable milestones guide](https://help.icemortgagetechnology.com/DocumentationLibrary/360/configurable_milestones.pdf) |
| Withdrawn / denied / cancelled | *(not mapped yet)* | **New** | ICE lists **Loan Status (1393)** and the date the status changed **(749)**. These are where the closed-out statuses (and the chat's 30-day clock) should come from. | [Encompass 15.1 release notes](https://help.icemortgagetechnology.com/DocumentationLibrary/360/RelNotesBroker-151.pdf) |

## How the connector talks to Encompass

| What we assumed | Status | What ICE's docs say |
|---|---|---|
| We can read who has a loan file locked | **Confirmed (endpoint)**, field names **Open** | `GET /encompass/v3/resourceLocks?resourceType=loan&resourceId={loanGuid}` lists a loan's locks; `GET .../resourceLocks/{lockId}` gets one. Response fields (user, lock type, time) aren't shown publicly. [Get List of Resource Locks](https://developer.icemortgagetechnology.com/developer-connect/reference/get-list-of-resource-locks) |
| The API can force a lock open, and we never use it | **Confirmed** | An "Unlock Resource" (DELETE) endpoint exists. Our connector has no unlock method, by design. |
| Writes to a locked loan are refused | **Partly confirmed** | Write endpoints take an optional `lockId` "if a lock is held on the loan": you write *with* a lock you hold. Exactly how Encompass answers a write while someone else holds an exclusive lock needs a sandbox test. |
| We can tell if the lock holder is an underwriter | **Confirmed (path)**, field names **Open** | `GET /encompass/v3/users/{userId}?entities=Personas` returns a user's personas. [V3 Get Internal User Profile](https://developer.icemortgagetechnology.com/developer-connect/reference/v3-get-internal-user-profile) |
| Chat copies go into the conversation log | **Confirmed** | `PATCH /encompass/v3/loans/{loanId}/conversationlogs?action=add` with `name`, `company`, `email`, `phone`, `comments`, `isEmailIndicator`, `inLogIndicator`. **Two adjustments:** Encompass sets the entry's date itself (`createdDate` is read-only), so the original chat time goes in the comments; and there's no field for our message ID, so TPO Layer keeps its own record of what was copied (it already does). [V3 Create Conversation Log](https://developer.icemortgagetechnology.com/developer-connect/reference/create-conversation-log) |
| Underwriting conditions can be read and updated | **Confirmed (endpoint)**, statuses **Open** | `GET /encompass/v1/loans/{loanId}/conditions/underwriting`, plus manage, comments and documents. The list of status values isn't public, so our 6 statuses (Outstanding … Cleared) still need mapping to Encompass's. Lenders may use classic underwriting conditions or **Enhanced Conditions**; which one is a lender setup question. [Get All Underwriting Conditions](https://developer.icemortgagetechnology.com/developer-connect/reference/get-all-underwriting-conditions) |
| We can detect a "new condition sheet" | **Likely, Open** | Enhanced Conditions sends a **publishConditions** event. That is the best candidate for "underwriting issued a new condition sheet". Needs a sandbox test and the lender's process confirmed. |
| Encompass tells us about changes | **Confirmed, better than assumed** | Webhooks send loan events: **update, change, fieldchange, enhancedfieldchange** (with previous and new values), **lock / unlock** (exclusive), **milestone**, **condition** (create, update, comments, publish), **document / attachment**. They are not real-time, so retries are still needed (our design already retries). [Webhook loan events](https://developer.icemortgagetechnology.com/developer-connect/reference/wbhks-re-cat-loan) |

## Things to change when the real connector is built
1. Read milestones from the Milestones API, and add a **per-lender milestone → stage mapping** setting.
2. Map the closed-out statuses from **Loan Status (1393)** and its date **(749)**.
3. Write the conversation log entry with the chat time and sender inside `comments`.
4. Subscribe to webhooks (lock, unlock, enhancedfieldchange, condition, milestone) and keep the 5-minute check as a backup.
5. Allow the connector, and only the connector, to call `api.elliemae.com` (our safety check blocks that address everywhere today), with the sandbox address in settings.

## Questions for Zach
1. ~~Loan amount~~ Answered: both sync; base (1109) two-way, total (2) calculated by Encompass and read-only in TPO Layer.
2. ~~Closing date~~ Answered: scheduled closing → Estimated Closing Date (763).
3. **Conditions:** does your lender use classic underwriting conditions or Enhanced Conditions in Encompass?
4. **Sandbox:** when you're ready, the next step is Encompass API credentials for a test instance (through the lender's Encompass admin or ICE's partner program).
