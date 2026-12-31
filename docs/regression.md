# Parity regression report

## Final local regression · 31 December 2026

The standard suite passed 183/183 tests. The separate regression suite passed 139/139, including 15 new tests. The six engine files retained 100% statement, branch, function and line coverage. All 22 private-workspace browser journeys passed against a disposable store and a loopback AI fixture.

The production demo passed all 20 Chrome checks. The 15 manual-control, storage and resilience checks also passed in Microsoft Edge. Both browsers use Chromium. No physical device or live cloud provider was involved.

The [sandbox matrix](../src/sandbox/__tests__/matrix.regression.ts) exercised 5,469 states across the three presets. It checked all 351 combinations of project decisions both with and without paydown, all 4,575 rate and term positions for the solved portfolios, and 192 cash-flow stress cases. The checks reconcile the ledgers, mission status, covenant results, weekly cash and proceeds allocation.

| Reproduction | Expected result after the fix |
| --- | --- |
| Simulate Sample EV, then set the rate cut to 250 bps and the extension to 59 months | The 1.2493× DSCR is visibly below 1.25×. Radar, Debt Lab, Co-Pilot and reports preserve the breach. Only display precision changed. |
| Reset from a second tab while a rate field is focused, or clear browser storage with the save dialog open | The input, slider, notice, dialog, scenario list and KPIs agree with the restored state. |
| Preview a saved proposal and dismiss the rescue mission | The proposal and its figures stay selected. A new simulation returns to live terms. |
| Return a malformed record in a successful upload response, then retry with a real CSV | Data Hub shows a retry message and retains the selected file. Clearing a successful preview clears its status too. |
| Return HTML, an incomplete PDF or an incomplete XLSX with HTTP 200 | The browser checks the media type and file markers, reports the problem and accepts a valid retry. Switching companies cancels the pending export. |
| Export an accented or 80-character unbroken proposal name | The PDF preserves supported characters and wraps long labels. Unavailable glyphs use explicit Unicode code points. Excel keeps the original text. |

The [export load test](../tests/browser/export-load.mjs) submitted 50 Excel and six PDF requests together, reopened all 56 files, matched each to its visitor and checked the local store hash. The [report tests](../src/reports/sandbox.regression.ts) also compare the preview, Co-Pilot and exported numbers for baseline, partial and solved plans.

## Earlier verification after fixes · 31 December 2026

**All 29 previously failing checks passed on rerun.** The local verification included 153 unit and integration tests, 124 regression cases and 22 browser journeys, all passing. The unchanged financial regression cases now pass at exact covenant and rounding boundaries. A stale Capital edit is refused. A conflicting close stays in review and the existing cash schedule retains its original dates. The production PDF route has an additional Devanagari name check.

See [progress](../progress.md) for the changes, build checks and remaining limits. The following initial results and reproductions describe the behavior before the fixes. All findings use synthetic companies.

## Initial results · 30 December 2026

| Suite | Passed | Failed | What was exercised |
| --- | ---: | ---: | --- |
| Existing Vitest | 103 | 0 | 15 files. All six engine files retain 100% line, statement, function and branch coverage. |
| [Financial boundaries](../src/engine/__tests__/extreme.regression.ts) | 13 | 3 | 567 health profiles, 93 collection delays, 57 valuations around 19 known IRRs, 96 seeded loan portfolios and exact monetary boundaries |
| [Imports and review](../src/db/intake.regression.ts) | 58 | 11 | 500 and 501 rows, calendar errors, units, formula cells, source attribution, competing confirmations and rollback |
| [Local persistence](../src/db/storage.regression.ts) | 12 | 3 | 32 simultaneous decisions, 24 scenario writes across two companies, concurrent readers, duplicate imports, injected I/O errors and a terminated child writer |
| [Co-Pilot and reports](../src/reports/grounding.regression.ts) | 15 | 9 | Missing values, source IDs, lender matching, 43-project pagination, zero debt, negative values, non-Latin names and scenario changes |
| [Headless Chrome](../tests/browser/regression.mjs) | 18 | 3 | All six pages in both themes at seven widths, 32 combinations of five cash controls, all 121 WACC steps, multi-tab edits, uploads and parsed downloads |

The 124 additional Vitest cases produced 98 passes and 26 failures. The 21 browser journeys produced 18 passes and 3 failures. The browser checks reproduce the wrong-lender and stale-forecast cases already covered by Vitest and add the stale Capital tab case. These counts measure failed checks. Several checks share a cause.

TypeScript, ESLint and the production build passed. The browser run recorded no unhandled page exceptions or unexpected console errors. It also confirmed that stale profile, review, report and debt scenario submissions are rejected. A locked loan correction and a project exit flowed into the selected debt scenario and both downloadable reports.

**Scope.** The [browser fixture](../tests/browser/fixture.mjs) runs the production build, real AI SDK and synthetic documents against an in-process loopback provider. The provider supplies controlled good and bad responses. Results measure application behavior with those responses. No live model quality, cloud integrations, other browser engines, physical mobile devices, real client data or hosted storage were tested. The server logged SDK warnings about deprecated `generateObject` and unsupported schema-based response formatting in the compatible adapter. The application still performed its own validation.

## Run the checks

Run from the finance repository after installing the locked dependencies. Chrome must be installed for the browser suite. The private-workspace server binds only to an ephemeral loopback port. The private suite checks the randomly generated company ID before submitting changes and removes its temporary workspace on exit. It does not need the desktop dashboard, a database URL, an AI key or a model installation.

```sh
npm run test:coverage
npx tsc --noEmit
npm run lint
npm run build
npm run test:regression
npm run test:benchmark
npm run test:browser
```

`test:benchmark` follows messy inputs from end to end without a network or a paid API. It covers multi-year tables in lakhs, crores and other units, scanned and sparse pages, debt that does not reconcile, all 64 combinations of the six records, the Co-Pilot questions, and one annual report from upload to the board pack. The model is replaced by a fixture that cites printed figures, including wrong ones.

For the demo suites, start the local production build with `npm run start -- --hostname 127.0.0.1 --port 3000`. In another terminal in the same repository run the following commands.

```sh
npm run test:sandbox
npm run test:export-load
```

Set `PARITY_URL` to test a server on another address.

The sandbox command runs the SVG Datum Rail, WebGL debt balance and offline Co-Pilot journeys, the [manual control and storage cases](../tests/browser/sandbox-controls.mjs), and the [failure and retry cases](../tests/browser/resilience.mjs). The two latter scripts also accept the `HELIOS_BROWSER` environment variable for a locally installed Chromium channel.

Each command should exit successfully. The regression suites use ordinary assertions, with no expected-failure exceptions. The original engine coverage requirements remain in force.

## Original high-priority failures

| Case | Reproduction and observed outcome | Required behavior |
| --- | --- | --- |
| Reporting date and forecast | Confirm consolidated FY26 statements ending 2026-03-31. The FY26 Dossier preview, PDF and Excel workbook all include a cash schedule starting **2025-04-01**. [Confirmation](../src/db/review.ts#L244) updates opening cash. [Workspace assembly](../src/lib/workspace.ts#L69) retains the previous weeks. | Require a matching schedule or make the forecast unavailable until reviewed. Do not silently move the old assumptions to new dates. |
| Statement replacement | Confirm FY25 income as `FY 25` with the same dates and revenue 2,010. Two rows remain and the active revenue stays 1,460. Conversely, confirming a complete set ending 2024-03-31 using the existing FY25 label replaces the 2025 set and moves the active year backwards. [Matching](../src/db/review.ts#L197) uses label, type and scope. | Match by fiscal dates, scope and type. Surface conflicting labels and dates before overwriting verified records. |
| Covenant equality | Reprice a one-month 100 Cr loan from 7% to 6% with 1,507.50 Cr operating cash flow. The 100.50 monthly payment gives 1,206 annual debt service. At a 1.25 floor, the UI data reports **1.25 and breach**. The exact result passes. [Payment](../src/engine/debt.ts#L62) and [comparison](../src/engine/debt.ts#L122) reproduce the discrepancy. | Preserve exact equality in the comparison. Include a case just below the threshold that must still breach. |
| Lost Capital decision | Load the same Continue project in two tabs. Save Exit in one tab, then Review in the old tab. The second save replaces Exit, removing the selected proceeds. [The action](../src/app/actions/capital.ts#L18) reads the latest decision and uses that as the expected value. | Compare against the decision or revision the user saw and require refresh on a conflict. |
| Wrong entity in a cited answer | Ask “What is the interest rate for Fictional Bay Bank?” With a simulated model selecting the first allowed claim, Chrome shows **Western Mobility Finance at 11.5000%**, with four sources. The company is correct, the lender is wrong. [Candidate selection](../src/ai/copilot-evidence.ts#L165) supplies unrelated loans. | Decline missing or ambiguous entities before offering claims. Match the answer to the question as well as its evidence. |
| Unreliable original after retry | Simulate a disk-full exception after three bytes of a CSV are written. Retry the same file. The import succeeds, but the recorded original is still three bytes. [Original storage](../src/db/local-store.ts#L55) treats an existing path as success. | Publish complete originals atomically and verify existing content on retry. |

## Other original failures

| Area | Evidence and expected behavior |
| --- | --- |
| PDF draft evidence · 5 cases | A simulated mapping cites 42 as high-confidence FY25 consolidated operating cash flow. The [matcher](../src/ai/pdf.ts#L106) accepts a capex line, FY24, standalone scope, an INR lakh heading or a trailing minus sign. Reject or flag conflicting citations. Human confirmation is still required. |
| Spreadsheet and CSV drafts · 3 cases | [Ledger parsing](../src/ai/ledger.ts#L101) drops 4,800 under an empty header, treats a USD-formatted 120 as high-confidence INR, and changes 8.5 to 850 with Excel's literal percent format `0.0"%"`. Preserve units and scale or require correction. |
| Additional Co-Pilot matching · 5 cases | A missing project yields portfolio recommendations. Harbor North selects Harbor. Delta-West Bank offers four lenders. Asking for each loan at Shared Bank yields one of two maturities. Including a verified 2032 maturity date triggers the reporting-year filter. [Reproductions](../src/reports/grounding.regression.ts#L142) distinguish model selections from the candidate lists themselves. |
| Dossier provenance · 2 cases | Two corrected principals at `Ledger!B2` and `Ledger!B3` lose B2 in the [source list](../src/reports/dossier.ts#L48). A synthetic workspace containing both scopes cites a standalone document in a consolidated report. Preserve contributing locations and scope. The latter fixture directly supplies both scopes to the report builder. |
| PDF character fidelity | The company name सूर्य ऊर्जा fails text extraction after [PDF serialization](../src/reports/pdf.tsx#L9). Devanagari text survives the Excel test. PDF text recovery was tested programmatically. |
| Money rounding and range · 2 cases | A one-month 3 Cr loan repriced to 2% has an exact 3.005 payment. It reports 3.00 instead of 3.01 under half-up rounding. At the extreme valid input `9007199254740992.01`, equal proceeds and debt leave 0.01 outstanding after [Capital](../src/engine/capital.ts#L165) converts decimal proceeds to a JavaScript number. Direct decimal text clears the balance. |
| Persistence error reporting · 2 cases | [Import](../src/db/repository.ts#L128) writes an untracked original if the database lock is busy. Simulating a lock-removal permission error after [atomic rename](../src/db/local-store.ts#L48) reports a failed scenario save even though the scenario persists. Distinguish a committed write from cleanup failure. |

**Recovery observation.** An intentionally terminated test writer preserved the last complete snapshot. A stale lock then blocked new writes. After verifying the child had exited, the test removed only its own temporary lock and verified that writing resumed. This test checks snapshot integrity and recovery. Automatic recovery remains a gap.
