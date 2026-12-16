# Product-rule checks: test list

Each line is one pass/fail check. Run them with `npm test` (and `npm run test:e2e` for the browser walk-through).

## Rule 1 · Conditions: upload never submits  
`checks/conditions.test.ts`

- an upload leaves the condition 'Uploaded', not 'Submitted', and the loan stays Approved with Conditions
- uploading every open condition still submits nothing
- adding a second file to an uploaded condition keeps it waiting for Submit
- the pipeline tells the partner to press Submit after uploading
- Submit with nothing uploaded is refused
- a partial submit (only some conditions uploaded) works; the rest stay as they were
- a second partial submit later sends only the newly uploaded condition
- a resubmit after underwriting rejects a condition works and clears the old rejection reason

## Rule 1 · Broker walk-through in the browser  
`e2e/broker-conditions.spec.ts`

- the pipeline loads with synthetic SBX- loans only
- uploading a condition does not submit it; Submit does (partial submit)
- a rejected condition can be re-uploaded and resubmitted

## Rule 2 · Every URLA field on the 1003  
`checks/urla-coverage.test.ts`

- covers every section of the official form
- every item on the official form has a field on the 1003 screen
- the screen label uses the form's wording
- the file matches what is really on the screen (it hasn't gone stale)
- has no duplicate rows
- the 1003 screen builds its sections from URLA_SCHEMA, so every schema field is on screen

## Rule 3 · System of record and two-way sync  
`checks/two-way-sync.test.ts`

- a loan amount changed in Encompass shows in the TPO pipeline after a sync, and not before
- a milestone moved in Encompass moves the loan's stage in the pipeline
- an underwriter clearing a condition in Encompass reduces the open conditions in the pipeline
- an underwriter rejecting a condition puts it back on the partner, with the reason
- a 1003 field changed in Encompass shows on the TPO 1003
- a pull never wipes out a partner's upload that is waiting to be submitted
- uploading alone sends nothing to Encompass's conditions; Submit sends the condition and the new loan status
- a 1003 edit in the TPO layer reaches Encompass
- a refused action changes nothing anywhere
- the TPO layer's own changes don't bounce back as Encompass changes
- a change is kept in the TPO layer even while Encompass is down, and reaches Encompass once it's back
- when both sides change a field the lender owns (loan status), Encompass's value wins and the conflict is logged
- when both sides change a field the TPO layer owns (a 1003 value), the TPO value wins and is sent back to Encompass
- only accepts synthetic SBX- loans
- hands out copies, so editing a copy doesn't change Encompass

## Rule 6 · Encompass file locks  
`checks/file-locks.test.ts`

- is detected: the change is kept in the TPO layer and marked 'Waiting to sync – file in use'
- shows who has the file open when the API tells us
- still explains plainly when the API won't say who
- retries automatically on a schedule, not before, and syncs once the file is closed
- more changes made while waiting all go out together, and the wait start time is kept
- raises an alert when a change stays unsynced past the set time
- a restricted shared lock (Encompass desktop) only blocks adding or removing a borrower
- no waiting state ever claims the change is saved or synced ("Not synced" is fine)
- only the synced state says synced
- the connector has no unlock, release or force method
- syncing leaves the lender's lock exactly as it was
- no code in the data layer asks Encompass to unlock (the Resource Lock API's force option)

## Rule 7 · Section-level editing  
`checks/section-editing.test.ts`

- maps 1003 fields to their form section
- maps other actions to their screen
- a broker on the 1003 and a processor on conditions can both save, and both changes reach Encompass
- a second person can't change a section someone else is working in, and is told who has it
- the section frees up when the holder leaves it
- the section frees up after the holder has been idle for the set time (a closed laptop doesn't block everyone)
- the same person can keep editing their section

## Safety · No real-looking PII  
`checks/no-real-pii.test.ts`

- spot real-looking SSNs but allow numbers the SSA never issues
- every loan number is synthetic (SBX-)
- no value anywhere looks like a real SSN
- SSNs are stored as the last 4 digits only
- account numbers are stored as the last 4 digits only
- no value holds a full-length account number (8+ digits in a row)
- finds the files to scan
- no real-looking SSN appears in any of them
- activity logs and condition messages on the sample loans are clean
- typing a full SSN into the 1003 is refused, and the full number is not echoed back or logged
- a full upload → submit → sync workflow prints and logs nothing that looks like PII

## Safety · Secrets, production systems, one connector  
`checks/safety.test.ts`

- finds the repo's files
- no .env file is committed (secrets belong in .env.local, which git ignores)
- no file contains an API key, token, private key or hard-coded password
- no app code contains an Encompass or DocMagic web address
- the loan data layer and its mocks make no network calls
- uses the mock by default
- refuses any other provider
- only the data layer (lib/los) uses the connector
- only the connector folder talks to the pretend Encompass
- the sync engine knows the connector only by its contract, so connectors can be swapped
- the connector picker refuses anything but the mock until a real connector is approved
