# TPO Layer (sandbox)

Partner-portal pipeline for wholesale and non-delegated loans, built from the TPO Layer prototype. Synthetic data only.

## What's here (slice 1)
- **Pipeline screen** (`app/pipeline/`): "Needs my action" queue, table and board views, searches, filters, saved filter chips, sorting.
- **Loan drawer**: whose turn, key dates, Initial CD deadlines with the sign-off checklist, stage-by-stage status tracker, conditions.
- **Rules** (`lib/domain/`): stages, TRID and disclosure-desk business days, ICD order/send/receive dates, whose turn, attention reasons, urgency, filters. Covered by `lib/domain/pipeline.test.ts`.
- **Data doorway** (`lib/los/`): every screen gets loans through `getLos()`. Today that's `mockEncompass` (24 hand-built SBX- loans dated relative to today).

## Drawer actions (slice 2)
- Upload a document to a condition, then submit uploaded documents to underwriting (or purchase review). Uploading never submits; the Submit conditions button sends whatever is uploaded, and any submit moves the loan to Conditions Submitted.
- Message the underwriter on any condition.
- Upload ICD sign-off items (tax info, HOI binder, invoices) and order the ICD once the sign-off is clear.
- Request a rate lock or lock extension.
- Rules: `lib/domain/actions.ts` (tests in `actions.test.ts`). Saving: `lib/los/browserMock.ts` keeps each tester's changes in their own browser; "Reset sample data" undoes them. Only file names are recorded; files are never stored.

## 1003 / URLA (slice 3)
Every field on the current Fannie Mae Form 1003 / Freddie Mac Form 65 (Effective 1/2021): Borrower Information Sections 1a–9, Lender Loan Information L1–L4, the Additional Borrower form (up to 4 borrowers), the Unmarried Addendum and the Continuation Sheet.
- `lib/domain/urlaSchema.ts` is the single field list (labels, types, picklists, required and show-when rules). The screens and the completeness checks both come from it.
- `lib/domain/urla.ts` has the picklists, math (income including self-employment and net rental, proposed payment, DTI, LTV/CLTV, L4 funds to close) and editing rules.
- `lib/domain/urla.test.ts` includes a coverage test that checks the schema against every labelled item on the official form.
- Every "Does not apply" box is there; a block left empty without it checked is flagged.
- SSNs: the sandbox keeps only the last 4 digits; the rule refuses anything longer.
- Editing locks at Clear to Close and on withdrawn, denied or cancelled loans. Each edit is logged in Activity.

## Pricing engine (slice 4)
- `lib/pricing/products.ts`: 10 products, eligibility rules (agency max LTVs, sample lender overlays) and the Fannie Mae LLPA Matrix 09.09.2026 (Classic FICO), checked cell by cell against the published PDF.
- `lib/pricing/config.ts`: lender settings (sample rate sheet, lock terms, channel pricing, caps, comp, adjusters, Jumbo/Non-QM grids, official 2027 conforming and 2026 FHA loan limits, overlays, product switches), market-move publishing and CSV import/export.
- `lib/pricing/engine.ts`: eligibility, adjustments, quote, rate ladder and all-product search. Tests in `engine.test.ts` and `lock.test.ts`.
- Loan drawer → Pricing: inputs from the 1003 plus pricing-only inputs, compare products, rate sheet with DTI at each rate, price breakdown, lock, extend, relock at worst case. Locks store the price snapshot.
- `/pricing`: Quick Pricer for a scenario with no loan. `/admin/pricing`: lender pricing settings.
- Credit score is a sample value per loan until the Credit slice is built.

## Run it locally (one command)

    npm run sandbox

That installs packages if needed, runs every test and product-rule check, and starts the app at http://localhost:3000. Everything runs against the mocks: synthetic SBX- loans and a pretend Encompass. Nothing reaches a real Encompass or DocMagic. It needs Node.js 20 or newer.

Other commands:

| Command | What it does |
|---|---|
| `npm run sandbox:app` | Start the app on the mocks without running the checks first |
| `npm test` | Unit tests plus the product-rule checks in `checks/` |
| `npm run test:e2e` | Browser walk-throughs in `e2e/` (first time: `npx playwright install chromium`, or use your Chrome with `E2E_CHANNEL=chrome npm run test:e2e`) |
| `npm run build` | Production build check |
| `npm run health -- production` | Is the site healthy? Plain-English report (also `staging`, `local`) |
| `npm run staging -- <branch>` | Send a finished, checked branch to the staging site |
| `npm run rollback` | Put the previous production version back live (RUNBOOK.md → "Roll back") |

On Vercel: import the repo; no environment variables are needed yet (`LOS_PROVIDER` and `ENCOMPASS_CONNECTOR` default to `mock`).

## Running it for real: environments, releases, alerts
Staging and production, approval-only releases, one-step rollback, error tracking, uptime and business alerts are all set up in code. Accounts still need creating; see **RUNBOOK.md** (written for a non-programmer). For a hired developer: **docs/developer-handoff.md**.

## How work gets built: the agent loop
In Claude Code, run `/build-feature <what you want>`. Five agents (`.claude/agents/`) take it through **planner → builder → tester → compliance-reviewer → lessons-keeper**, with up to 5 fix rounds, then give you a plain-English summary. Bugs go through `/fix-bug <what happened>`, which ends with you approving the fix on staging. Nothing reaches production without your approval. The rules every agent follows are in `CLAUDE.md`. The data model (TPO layer as system of record, one Encompass connector) is in `docs/data-model.md`.

## Not built yet
Pricing engine, URLA/1003 sections, fees, lender admin, sign-in, shared saved data (Supabase), lender-side responses (underwriter clearing/rejecting, lock desk approving), the real Encompass adapter.

## Slice 5: Fees

- **Fees** tab in the loan drawer (under Loan tools): every closing cost grouped by Loan Estimate section (A, B, C, E, F, G, H), with service provider, who pays, affiliate, Loan Estimate amount, current amount, change, and tolerance.
- **Add fee** from a 55-fee catalog (searchable), or **Add custom fee**. Fees can be renamed, repriced or removed until the loan funds.
- **Tolerance check (TRID)**: 0% bucket (each borrower-paid increase, including fees added after the LE) and 10% bucket (total of borrower-paid 10% fees vs 110% of disclosed). Section C fees from a provider not on the lender's written list have no limit. A red "!" on the Fees tab means a cure is due.
- Borrower-paid broker comp shows in Section A (set in Pricing). Fee changes flow into Compliance (points and fees).
- Rules: `lib/domain/fees.ts` (tests in `fees.test.ts`). Sample loan with a cure: Brianna & Kyle Foster.

## Slice 6: Documents (file manager)

- **Documents** tab in the loan drawer (under Loan file): every document in the loan file, in eFolder-style folders (Application, Disclosures, Credit, Income and employment, Assets, Appraisal and property, Title and closing, Insurance, Invoices, Conditions: other, Other).
- Uploads from **conditions** and **ICD items** land here automatically, filed by the condition's wording and tagged to the condition. Files can also be **dragged in** (or chosen) straight into the file manager; the folder is guessed from the file name and can be changed before saving.
- **Preview** PDFs and images in the app; **Download** or **Open in new tab**. TIFFs download only.
- **Rename**, **move** (folder picker, or drag a document onto a folder), and **versions** ("Upload new version"; re-uploading the same file for the same condition also makes a new version). Older versions stay viewable.
- Sandbox storage: file bytes stay in the tester's browser (IndexedDB, `lib/los/docStore.ts`); the action log records only name, size, type and key. Sample loans come with generated "SAMPLE" PDFs. "Reset sample data" also clears saved files.
- Rules: `lib/domain/docs.ts` (tests in `docs.test.ts`).
- Fix: saving a field with Enter no longer closes the loan file.

## Slice 7: Document review, flags, descriptions, comments

- **Viewing as** switch in the header (sandbox only): Broker or Lender underwriter. Each action records who did it.
- **New flags**: a document is highlighted (New, New version, New comment, Rejected, Cleared) when the other side uploaded, reviewed or commented since you last opened it. The Documents tab shows "N new"; "Mark all as seen" clears them. Kept per role, in this browser.
- **Underwriter review**: Clear or Reject (reason required, shown to the broker), or Undo. The decision covers the version reviewed: a new upload goes back to Awaiting review. Document only: the condition's status doesn't change.
- Filters: All, New, Awaiting review, Rejected.
- **Description** and **Comments** on every document (comments signed Broker or Underwriter).
- Rules: `lib/domain/docs.ts`, actions `reviewDoc`, `describeDoc`, `commentDoc` (tests in `docs.test.ts`).

## Slice 8: Cash to close on the Pricing screen

- Right-hand panel on the loan's **Pricing** page: estimated **cash to close** at the selected rate, with the breakdown (purchase price, payoffs, closing costs, prepaids incl. prepaid interest at the rate, escrows, discount points; minus loan amount, seller credits, other credits, lender credit) and whether liquid assets on the 1003 cover it.
- **Chart**: cash to close at every rate on the sheet (top) and the points paid or lender credit at each rate (bottom), sharing the rate axis. Hover for the numbers; click a rate to select it (floating loans). Table view available.
- A lender credit only pays closing costs, prepaids and escrows; any extra is shown as unused. Correspondent loans: the sheet price isn't the borrower's, so only prepaid interest moves.
- Rules: `lib/pricing/cashToClose.ts` (tests in `cashToClose.test.ts`). Sources: 1003 L4 (price, payoffs, loans, credits), Fees (borrower-paid), pricing engine.

## Slice 9: Credit report and dual AUS

- **Credit** tab (Loan tools): representative score (lowest middle score), current report, expiration (120 days from the pull; flags reports that expire before closing), inquiries, scores by bureau for each borrower, utilization, lates, report history.
  - **Reissue a credit report**: pick the agency and enter the report's reference number. Keeps the original pull date; no new hard inquiry. **Order new report** does a fresh pull (confirmation required).
  - The new score flows to pricing and AUS; each report is filed in Documents under Credit.
- **AUS (DU / LPA)** tab: Run both, Run DU or Run LPA. Side-by-side cards (recommendation, case ID and submission number, DTI, LTV/CLTV, score, reserves vs required, findings by category), "DU and LPA disagree" banner, best-result tag, "Submit with DU/LPA findings", side-by-side comparison with differences highlighted, run history. "Rerun needed" lists what changed since the run (amount, rate, DTI, LTV, score, new credit report). Findings PDFs go to Documents under a new Underwriting folder.
- Sandbox: no credit agency, Fannie Mae or Freddie Mac is contacted. Credit is generated from the reference number; DU and LPA are imitated with simple sample rules (`lib/domain/credit.ts`, `lib/domain/aus.ts`, tests in `credit-aus.test.ts`).

## Slice 10: Income calculator (redaction + calculation)

- **Income calculator** tab (Loan tools). Pick the documents (Documents › Income and employment), pick the loan type (FNMA, FHLMC, FHA, VA, USDA), press **Run income calculator**:
  1. **Redact** every page with the Income Doc Redactor's rules (SSN/ITIN, borrower names, addresses, account/ID numbers, phone/email, dates of birth, EINs; W-2 box 5 and box 12 stay visible). Text-layer PDFs are read directly; scans and photos go through OCR (Tesseract, in the browser). The flattened redacted PDF is saved to Documents.
  2. **Read** the figures from the redacted text only (`lib/income/reader.ts`). Today: a sample reader for the sandbox's synthetic pay stubs, W-2s and VOEs; anything else is listed as unread. An AI reader can be added later behind the same interface.
  3. **Calculate** with the Income Calculator engine (`lib/income/engine.js`, ported unchanged) and its document merge (`lib/income/merge.js`).
- Results: qualifying income vs 1003 income, each employment's lines (history, method, guideline cite, monthly), flags (not counted / check / note), "decline has stabilized" and "exception documented" toggles, all five programs compared, what was read, rules applied, notes.
- **Export**: the MGIC Income Calculation Worksheet (.xlsm, from `public/templates/`) and a findings PDF (also saved to Documents › Underwriting).
- Everything runs in the browser; nothing is uploaded. OCR and PDF reader files are copied from node_modules into `public/vendor` by `scripts/copy-vendor.mjs` (runs on install and build).
- Sample loans now carry synthetic pay stubs and W-2s or VOEs that match their 1003 income (`lib/los/mockIncomeDocs.ts`).

## Slice 11: Doc packages (DocMagic layer)

- **Doc packages (DocMagic)** tab (Loan tools): initial disclosures, redisclosure (with change of circumstance), Initial CD and closing package.
- **Requirements engine** (`lib/docs/requirements.ts`): the documents each package needs for this loan (federal items with citations, program items for FHA/VA/USDA, riders, right of rescission, and sample state items for IL, IN, MI, OH, WI including the Fannie/Freddie security instrument). Sample rules: confirm with compliance.
- **TRID timeline**: initial LE within 3 business days of application, last day a revised LE can be received (4 business days before closing), Initial CD received 3 business days before closing, consummation.
- **Packages**: request (when the lender draws for this partner) or draw in DocMagic, DocMagic audit results, TPO Layer's check of the package against the requirements (missing documents block sending; "Add to package"), send for eSign, signer status (with "Simulate" buttons in the sandbox), cancel. Signed packages are filed to Documents; disclosure status and the ICD dates update.
- **Per-partner setting** for which packages the broker draws itself (lender view edits it; sandbox keeps it in the browser).
- DocMagic is a stand-in (`lib/docs/packages.ts`, `docMagicSandbox`): nothing is sent to DocMagic or to a borrower. Tests in `lib/docs/packages.test.ts`.

## Slice 12: Start a loan (register), MISMO 3.4

- **New loan** button in the header: **Import a MISMO 3.4 file** (drag in or choose the .xml exported from the broker's LOS) or **Start from scratch**.
  - The import reads borrowers, contact details, current address, employers and income, subject property, loan terms, proposed housing expenses, assets, debts, earnest money and gifts. It lists what it didn't bring over (declarations, demographics, military, REO). Only the last 4 digits of an SSN are kept.
  - Review screen: channel, purpose, product, amount, rate (optional), loan officer, estimated closing, borrowers and property, with plain-English "Needed" items and a possible-duplicate warning.
  - **Register** creates the loan at "Loan Registered" with a sample SBX-27xxxx number and opens it. In the real build, Encompass creates the loan and assigns the number.
- **Export MISMO 3.4** button on every loan (header of the loan file). "Download a sample file" in the New loan window gives a synthetic MISMO file to test with.
- Code: `lib/los/mismo.ts` (import/export; element names UNVERIFIED against real LOS files), `lib/los/register.ts`. Tests: `lib/los/register.test.ts` (round trip on every sample loan).

## Slice 13: SmartFees on the Fees page
- New **SmartFees** panel at the top of Fees. Pick a **full quote** (guaranteed, with a title and settlement provider from the directory) or a **pre-qual quote** (itemized estimate, no providers), plus the owner's policy on purchases.
- The quote prices lender's title policy, settlement, CPL, endorsements, search and exam, recording (mortgage, deed or release) and seller-paid transfer taxes by property state and county.
- Side by side: what's on the loan now, the quote, and the change. Tick the lines to apply. After the Loan Estimate, a preview shows the tolerance cure before you apply; disclosed amounts never move. Before disclosure, the estimate moves with the fee.
- Only the newest quote can be applied. Earlier quotes stay in a history list, and every order and apply goes in Activity.
- **Sandbox only:** quotes come from a stand-in (`smartFeesSandbox`) with sample rate rules for IL, IN, MI, OH, WI. Nothing is ordered from Cotality. The real build swaps in a SmartFees connection (API or Encompass Service Orders) behind the same `FeeVendor` shape; fee mapping is UNVERIFIED.
- Code: `lib/fees/smartfees.ts`, `app/pipeline/SmartFeesPanel.tsx`; actions `orderFeeQuote`, `applyFeeQuote`. Tests: `lib/fees/smartfees.test.ts`.

### Slice 13b: Partner setup, SmartFees permissions and override
- New **Partner setup** page (lender admin, linked from the pipeline header). For each channel the lender sets who draws each DocMagic package and the partner's SmartFees access (no access, order only, order and apply).
  - **Wholesale:** the broker may be allowed to draw initial disclosures. Redisclosures, the Initial CD and the closing package are always lender-drawn (rule enforced in `lib/domain/partner.ts`).
  - **Non-delegated correspondent:** every disclosure package can be given to the correspondent. Drawing the Initial CD also means the correspondent self-sends the ICD on the pipeline.
- **What the partner is allowed to do:** a plain-English outline per channel, shown on Partner setup and on each loan's Doc packages screen. It replaces the old "Who draws what" checkboxes.
- **SmartFees after the Loan Estimate:** applying a quote is locked. Only the lender sees an **Override** button; it opens a warning with the tolerance impact and asks for a reason. After an override, the Fees screen shows a red warning listing each fee that changed (from → to) until a redisclosure is **sent**, the Fees tab gets a "!" badge, and Activity logs "OVERRIDE".
- Sandbox: partner settings are kept in this browser (key `tpo-layer-partner-v2`); the earlier per-partner draw setting is no longer read.
- Tests: `lib/domain/partner.test.ts`, more in `lib/fees/smartfees.test.ts`.

## Slice 14: Editable pricing inputs, renovation and construction loans
- On **Pricing**, the pricing inputs are now editable: loan purpose, occupancy, property type and units, property state, sales price, appraised value, subordinate financing and first-time homebuyer use dropdowns or dollar boxes. Every change writes to the 1003 (the link under each box shows where) and reprices right away. LTV/CLTV, DTI and credit score stay read only.
  - Locked loans: inputs are read only (changes go to the lock desk). After clear to close the 1003 is locked, so these are too.
  - Purchase ↔ refinance can only change before the Loan Estimate; rate/term ↔ cash-out can change any time before clear to close.
  - Subordinate financing edits the single new mortgage on 4b (adds it or removes it). With two or more, change them on 4b.
  - First-time homebuyer sets declaration A1 (Yes = no borrower owned a home in the last 3 years).
- New **Transaction type**: Standard, Renovation or Construction-to-permanent (1003 L1 transaction detail).
  - **Renovation:** renovation costs (1003 L4 line B) and the "as completed" appraised value. Purchase LTV is based on the lower of the as-completed value or the sales price plus renovation costs; refinance LTV on the as-completed value. Conventional renovation costs are capped at 75% of that basis (manufactured: lesser of $50,000 or 50%). FHA shows Limited 203(k) (up to $75,000) or Standard 203(k).
  - **Construction-to-permanent:** single or two closing, lot price and construction costs (1003 L1). Purchase LTV is the lower of the as-completed value or lot plus construction; refinance (borrower owns the lot) uses the as-completed value. Conventional max 95% LTV. No cash-out.
  - Renovation: Conventional, FHA and VA. Construction: Conventional, FHA, VA and USDA. Jumbo and Non-QM aren't offered for either (sample lender overlay).
  - New lender adjusters (sample): renovation -0.250, construction -0.375, editable in Lender pricing settings → Lender adjusters.
- The **Quick Pricer** has the same transaction type (with renovation costs, lot price, construction costs and closing type) and shows the LTV basis it used. The property state is now a dropdown there too.
- Code: `lib/pricing/basis.ts` (one LTV basis rule shared by the 1003 and pricing), `lib/pricing/facts.ts` (edits → 1003), `txnRules` in `lib/pricing/engine.ts`. Tests: `lib/pricing/facts.test.ts`.

## Slice 15: Lender pricing settings as a product tree
- **Lender pricing settings → Product tree** (the new first tab) lays the products out as a tree: **All products → investor → loan type → product**. Investors: Fannie Mae / Freddie Mac (Conventional), Ginnie Mae (FHA, VA, USDA), Private investor (Jumbo), Non-QM investor.
- Click any level to see and change its settings. A setting made on a level **flows down to every product below it**; a lower level can **change it** (override), and "Reset to inherited" removes the change. Each setting shows where it comes from, and warns when a level below has its own value (so a change here won't reach it). The tree shows a count on each level that sets anything itself.
  - Settings kept by key inherit key by key: channel adjustments, lock-period adjustments, state adjusters, offered on/off per channel and price caps per channel.
- What's on the tree:
  - **Price adjusters:** a price adjustment at any level, channel, lock period, loan amount tiers, property state, escrow waiver, renovation, construction, FHA/VA/USDA credit score tiers (Ginnie Mae), FHA high-balance.
  - **Eligibility rules:** offered to wholesale / non-delegated, minimum credit score, maximum DTI, and a new **maximum LTV** overlay.
  - **Price caps and comp:** maximum price per channel, lender-paid comp % and dollar maximum.
  - **Rate sheet and grids:** each product's base prices; the Jumbo and Non-QM investor grids and add-ons.
  - **Custom adjusters:** name, points and conditions (credit score, LTV, CLTV, loan amount, DTI, units, lock days, occupancy, property type, purpose, state, transaction type, channel). They add up down the tree; a lower level can change the points or turn one off.
- The Rate sheet tab still publishes market moves and imports/exports the whole sheet. Lock terms keeps the extension and relock settings (lock-period price adjustments moved to the tree).
- Settings saved in a browser before this change are moved onto the tree automatically (nothing is lost).
- Code: `lib/pricing/tree.ts` (tree, inheritance, custom adjusters), `lib/pricing/config.ts` (version 2 + migration), `app/admin/pricing/ProductTree.tsx`. Tests: `lib/pricing/tree.test.ts`.
