# Parity Turnaround OS · Progress

**Parity v1.6 Phase 5 complete · Integrated turnaround planning, executive dossier and benchmark suite.** All local verification and regression checks passed. The three public cases remain browser-isolated across modules 00–05. The [regression report](docs/regression.md) preserves the original failures and verification results.

| Phase | Status | Completion evidence required |
| --- | --- | --- |
| 0 · Agent scaffolding | Complete | Nine Markdown files, four valid skills, working local links and schema parity with the brief |
| 1 · Foundation and seed | Complete | Next.js 16.5.3, strict TypeScript, Turbopack, Tailwind v4, nine typed Drizzle tables, local persistence, repeatable synthetic seed and passing verification gates |
| 2 · Deterministic engine | Complete | All six source files have 100% statement, branch, function and line coverage. All 67 tests passed with no skips. TypeScript and ESLint passed. |
| 3 · Pilot Panel and 01–04 | Complete | All four modules passed browser checks in Chrome. Project exits flowed through to debt paydown, a covenant cure and a persisted scenario. Both themes and keyboard controls were verified. |
| 4 · Data Hub, AI and Dossier | Complete | Confirmed imports reached the modules and both downloads. Local Co-Pilot returned a cited answer. PDF mapping and cloud configuration were tested with simulated model responses. |
| A · Parity and Kinetic Japanese Joinery | Complete | Six modules in two themes, procedural Radar and Debt instruments, accessible alternatives, branded exports and the renamed demo. |
| B · Browser-local sandbox | Complete | Three validated presets, live rescue objectives, per-preset storage, offline cited Co-Pilot answers and live PDF/Excel reports. |
| C · Production readiness | Complete | Neon, self-hosted Better Auth, isolated private workspaces and the public sandbox passed the local production gate. |
| v1.1 · Precision Datum Rail, welcome, guide and BYOK | Complete | Interactive Radar, orientation, account-scoped keys, provider resolution and browser regression checks passed. |
| v1.2 · Phase 1 · Data reliability | Complete | Independent module activation, preserved debt figures, neutral covenant status and cash schedule renewal passed unit, regression and browser checks. |
| v1.3 · Phase 2 · Document intelligence | Complete | Staged PDF reading, scanned-page routing, unit, year and scope handling, and review beside the original passed unit, regression and browser checks. |
| v1.4 · Phase 3 · Financial intelligence | Complete | Executive questions, follow-ups with a Debt Lab handoff, multi-year trends and five emerging-risk patterns passed unit, regression and browser checks. |
| v1.5 · Phase 4 · Capital allocation and restructuring | Complete | Proposed projects, constrained allocation, terms by lender, covenant entry and lifetime cost comparison passed unit, regression and browser checks. |
| v1.6 · Phase 5 · Integrated turnaround plan, dossier and benchmarks | Complete | Forecast prefill, four horizons, actual weeks, one cash pool, an eight-section dossier and a benchmark suite passed unit, regression, benchmark and browser checks. |

## Parity v1.6 — Phase 5 (Integrated Turnaround Planning, Executive Dossier & Benchmark Suite) · 2026-12-31

**Forecast.** **Prefill from Verified Data** in 00 DATA and 02 SURVIVAL fills opening cash, contractual repayments, the average weekly run rate and working-capital days. Each figure is tagged Contractual, Historical Avg or User Approved. [forecast.ts](src/engine/forecast.ts) supports 4, 13, 26 and 52 weeks. Closing a week records actual cash, shows the variance and rolls the forecast on by one week. The last closed week can be reopened.

**One plan.** 02 SURVIVAL switches between the contractual and restructured debt schedule. [turnaround-plan.ts](src/engine/turnaround-plan.ts) runs one cash pool across Survival, Capital and Debt Lab. The **Cash Allocation Conflict** banner in 01, 03 and 04 states the exact shortfall. Radar compares the baseline with the combined plan, and the Datum Rail switches between them.

**Dossier.** The PDF and workbook have eight sections: executive summary with reconciliation status, survival plan, projects and allocation, debt scenarios and lender proposals, trends, top five risks, 30/60/90-day actions with owner placeholders, and source documents.

**Benchmarks.** `npm run test:benchmark` runs 109 cases in [tests/benchmark](tests/benchmark) without a network. The two-year report in lakhs gives 34 of 36 consolidated figures exactly, none wrong. The other two are left for a person because the page prints materials consumed, not the full cost of goods sold.

**Defect found by the benchmark.** Capital spending printed in parentheses was imported as a negative amount, which confirmation then refused. It is now stored as the amount spent, and a unit correction keeps the sign. The printed text stays in the source.

**Storage.** No migration is needed and `db:push` was not run. The turnaround plan is one revisioned `scenarios` row per company. The confirmed 13-week schedule is never changed by it.

**Limits.** Prefilled weeks repeat one annual average, so they show no seasonality. A confirmed figure that equals the average is tagged Historical Avg. The model in the benchmark is a fixture, so the suite measures checks and routing, not a provider's accuracy. Action owners are role placeholders.

- `npx vitest run` passed 649/649 in 44 files, `npm run test:regression` 140/140 and `npm run test:benchmark` 109/109. Every file in `src/engine/` has 100% coverage. `npx tsc --noEmit`, `npx eslint . --max-warnings 0` and `npm run build` passed.
- `npm run test:browser` passed 33/33 with one new journey. The public sandbox groups passed 24/24 with one new group. The export load and orientation checks passed. Checked 01–04 at 1440 px in light and at 390 px in dark.
- The parallel-write regression test failed once while three heavy suites ran together. It passed in the full rerun and in four runs on its own, at about 0.5 s each.
- Browser expectations changed for the eight-section dossier. An FY26 report now names the outdated schedule in its renewal notice, and the test still refuses any old cash week.
- After the last browser run of the private suite, one change kept negative amounts in the banner on one line. The build, unit, benchmark and public browser checks were repeated after it.
- Not tested: live Neon, a Vercel deployment or a real provider.

## Parity v1.5 — Phase 4 (Advanced Capital Allocation & Debt Restructuring) · 2026-12-31

**Project valuation.** [investment.ts](src/engine/investment.ts) values a proposed project from its own yearly cash flows, life, discount rate, construction time, tax, depreciation, working capital and residual value. It returns NPV, IRR, ROI, ROIC, payback and discounted payback. The five-year ledger model in `capital.ts` is unchanged.

**Allocation plan.** 03 CAPITAL has a constraint bar for budget, cash reserve, maximum risk and WACC. [allocation.ts](src/engine/allocation.ts) tests every combination of up to 12 proposals and picks the highest NPV that fits. Each deferral names every limit it failed. A plan needs a budget or a verified cash balance, and it never counts exit proceeds.

**Recommendations.** Ledger projects now show Continue, Defer or Exit from hold value against sale value after exit costs and waiting time, risk, remaining cash and debt priority. Debt has priority when DSCR is below 1.25× or a covenant is breached. The original five-year verdict stays visible beside it, and Co-Pilot and the dossier still cite that verdict.

**Terms by lender.** Each loan can take its own rate cut or refinance rate, extension, prepayment, moratorium, interest-only period, balloon and fee. These replace the common terms for that loan. Prepayments and fees use exit proceeds first and company cash second. DSCR covers the next 12 months, and the lab also shows service and DSCR after relief ends.

**Comparison.** Current baseline, rate cut, tenure extension and combined plan are compared on monthly service, DSCR, breaches, lifetime interest and fees. The dossier adds the lifetime cost and the terms by lender when a scenario is selected.

**Covenants.** Limits can be typed in 00 DATA or 04 DEBT LAB, or imported through four optional ledger columns. The template now downloads as XLSX or CSV. Older ledgers still import, and a blank cell never deletes a covenant. The first covenant replaces **Covenants not assessed** with live tests. Every edit is audited, and an edit from an outdated tab is refused.

**Storage.** No migration is needed and `db:push` was not run. Covenants use the existing table. One allocation plan per company is stored in the JSON of a `scenarios` row, and lender terms are an optional key in saved scenarios.

**Limits.** Proposals are approved or deferred in full. The private planner uses verified closing cash and does not deduct the cost of a Debt Lab scenario. Tax losses stay within a project. The allocation plan is not in the dossier.

- `npx vitest run` passed 591/591 in 40 files and `npm run test:regression` passed 140/140. Every file in `src/engine/` has 100% coverage. `npx tsc --noEmit`, `npx eslint . --max-warnings 0` and `npm run build` passed.
- `npm run test:browser` passed 32/32 with three new journeys. The public sandbox groups passed 23/23 with one new group, and the orientation checks passed. Checked both modules at 1440 px in light and dark themes, and at 900 and 390 px.
- The first browser run found the board pack growing from four pages to five. Cost rows now appear only with a scenario, and long sections use tighter rows.
- Browser expectations changed for the renamed WACC control and for tables that now share a page with the comparison.
- Not tested: live Neon, a Vercel deployment or a real provider.

## Parity v1.4 — Phase 3 (Financial Intelligence, Smarter Co-Pilot & Historical Trends) · 2026-12-31

**Co-Pilot.** An [intent resolver](src/ai/copilot-intent.ts) routes broad questions by wording and a [composer](src/ai/copilot-brief.ts) builds the answer from verified records and engine results in both demo and private workspaces. No provider is called for these answers. A false assumption is corrected with the verified figure first. Unknown lenders, projects and years are still declined. Single-figure questions keep the existing claim path.

**Follow-ups.** The private client sends up to four earlier questions and never answers. "That loan" resolves to the ranked lender, then to Debt Lab terms or a project comparison. One click fills Debt Lab or opens the project in Capital. Nothing is saved automatically. Demo conversations now survive control changes, and earlier answers are labelled.

**One-facility terms.** Debt Lab has an `Apply terms to` selector, backed by an optional `loanId` in [debt.ts](src/engine/debt.ts). Without it the results are unchanged. Saved terms for a facility that has left the ledger are never applied to the others.

**Trends.** [trends.ts](src/engine/trends.ts) compares two to five full-year closes and detects five patterns. Radar shows the [comparison table and four charts](src/app/radar/Trends.tsx), with a selector for the last year included. Private storage already kept one row per period, so no migration was needed. 00 DATA lists the years on file. The demo gains a synthetic FY23 close for comparison only.

**Limits.** The ledger holds one snapshot, so DSCR and grades for earlier private years use current repayments. The screen says so. Question routing uses English patterns, and unmatched wording falls back to the single-figure path.

- `npx vitest run` passed 501/501 and `npm run test:regression` passed 140/140. Every file in `src/engine/` has 100% coverage. `npx tsc --noEmit`, `npx eslint . --max-warnings 0` and `npm run build` passed.
- `npm run test:browser` passed 29/29 with two new journeys. The public sandbox groups passed 22/22 with one new journey, and the orientation checks passed. Checked trends and the drawer in light and dark themes, and trends at 390 px.
- One browser expectation changed because the prior-year review note now explains Historical Trends.
- Vitest fails to load every file when the shell path starts with a lowercase `c:\`. This likely explains the load failures noted in v1.3. Run it from `C:\`.
- Not tested: live Neon, a Vercel deployment or a real provider.

## Parity v1.3 — Phase 2 (Document Intelligence, Multi-Stage PDF/OCR & Side-by-Side Review) · 2026-12-31

**Reading a PDF.** The upload route reads every page with `unpdf` and [scores its text](src/lib/document-reading.ts). If any page is weak, it returns the page numbers and stores nothing. The browser retries those pages with [PDF.js](src/lib/pdf-browser.ts), rebuilding rows from text positions with CMap and standard font files served from `/pdfjs/`. What remains is classed as text, blank or scanned. Scanned pages are rendered to grayscale PNG and sent one per request to a vision model, only after the user chooses to read them. An import reads at most 12 scanned pages and asks for a page range above that. `Force Visual OCR` is available for any PDF. The server ignores browser text for pages it read well itself.

**Text-only models.** The [scan panel](src/app/data/ScanPanel.tsx) names the scanned pages and offers a vision provider, the readable pages alone or manual entry. OpenRouter switches model in one click. Switching from Groq to Gemini or OpenAI opens the key form with that provider selected, because one key is stored per account. Vision support is an allowlist in [byok.ts](src/lib/byok.ts), so an unlisted vision model is treated as text-only.

**Normalization.** The model proposes cited cells. [Code](src/lib/document-normalization.ts) then selects the amount from the cited row and year column, and leaves the figure blank when it cannot match one. It handles Indian and international grouping, rupee marks and parenthesised negatives. Rupees, thousands, lakhs, millions and crores convert to INR crores at two decimals. Each amount keeps its page, snippet, raw value, raw unit and confidence. Visual readings never exceed medium confidence. Records in a foreign currency are rejected.

**Review.** 00 DATA shows the [original page](src/app/data/DocumentViewer.tsx) beside [editable figures](src/app/data/Figures.tsx). Changing the unit reconverts every untouched amount. Prior-year, standalone and blank records start unselected, and only selected records are saved at confirmation. The profile accepts consolidated statements only, so a standalone record cannot be confirmed until its scope is changed. A failed import can be retried or entered manually.

**Operating limits.** Vercel rejects request bodies above 4.5 MB, below the app's 10 MB limit. `pdfjs-dist` 6.5.438 is the new dependency. Its assets are copied to the ignored `public/pdfjs` folder before `dev` and `build`. No schema migration is needed. The rule against sending images to a provider now has one exception, for scanned pages the user chooses to read.

- `npx vitest run` passed 423/423 and `npm run test:regression` passed 140/140. `npx tsc --noEmit`, `npx eslint . --max-warnings 0` and `npm run build` passed. Phase 2 made no change in `src/engine/`.
- `npm run test:browser` passed 27/27. The two new journeys cover a scanned page read through a vision model and column-ordered text rebuilt by PDF.js. The public sandbox groups passed 21/21 and the orientation checks passed.
- Checked the review at 1440, 820 and 390 px and in the dark theme. Fixed form styles that enlarged the checkbox and page box.
- Vitest occasionally failed to load any test file during development. A rerun passed each time. The cause is unknown.
- Not tested: a real vision provider, a real annual report, live Neon or a Vercel deployment. The Neon insert was made safe for repeated imports but has only been type-checked.

## Parity v1.2 — Phase 1 (Data Reliability, Partial Profiles & Reconciliation) · 2026-12-31

**Partial profiles.** [prepareProfile](src/lib/prepare-workspace.ts) returns a workspace for any owned company, with one readiness state for each of six records. The newest verified period is active and another year's figures never fill its gaps. [Partial scoring](src/engine/partial.ts) calls the existing formulas and masks every result without a verified source. Efficiency needs the income statement and balance sheet. Debt Servicing needs the loan ledger, income statement and cash flow statement. A grade needs all six pillars. The sandbox keeps the strict `prepareWorkspace` path.

**Data required.** A locked fader has no value, grade or lit lens and rests at the datum. Its inspector lists the missing records and links to the matching section in 00 DATA. Survival, Capital, Debt Lab and Dossier use the same [card](src/components/pilot/DataRequired.tsx). Exports keep all four sections and mark those without a source.

**Reconciliation.** Confirming a loan ledger no longer replaces balance sheet debt. The [engine](src/engine/reconciliation.ts) keeps both figures and their signed difference with a 0.01 Cr tolerance. The balance sheet governs leverage unless a reviewer selects the ledger. The decision is stored in the balance sheet's `lineItemsJson`, audited, and lapses when either figure changes. No schema migration is needed. Integrity checks never block confirmation. They cover duplicates, periods, units, a 90–110× scale gap, interest more than 25% from the ledger run rate, and opening, closing and schedule cash. Records overwritten by an earlier version show a warning. The original figure remains in the audit log.

**Covenants and schedules.** An empty covenant list reads `Covenants not assessed` in Radar, Debt Lab and Dossier. Terms with missing inputs are listed as pending. A newer close can be confirmed with an outdated schedule, which is marked for renewal and hidden from Survival until it is replaced. Renewal starts from the previous figures and keeps the record ID.

- `npx vitest run` passed 282/282 and `npm run test:regression` passed 140/140. All eight engine files have 100% coverage. `npx tsc --noEmit`, `npm run lint -- --max-warnings 0` and `npm run build` passed.
- `npm run test:browser` passed 25/25 with two new journeys covering a loan-only company, schedule renewal and an explained debt gap. The public sandbox groups passed 21/21 and the orientation checks passed.
- Five existing expectations encoded the all-or-nothing gate or the debt overwrite and were updated. No financial formula changed. The only edit to an existing engine file is the parameter types in `red-flags.ts`.
- Browser checks used disposable local storage. `npm run test:production` was not run because it writes to live Neon.

## Parity v1.1 · 2026-12-31

The [Precision Datum Rail](src/components/radar/PrecisionDatumRail.tsx) uses six HTML buttons and inline SVG. Faders and cards share selection, a keyboard-accessible inspector, the ratio filter and direct links to the appropriate module. Each [reading](src/lib/datum-rail.ts) uses the engine grade and a calibrated 8–92% scale with parity at 50%. A lower debt-to-equity ratio means more headroom. Debt servicing distinguishes the healthy DSCR floor of 1.50× from the loan covenant and shows interest coverage separately.

Completing a rescue triggers a brief upward sweep. The faders then settle at actual readings because clearing the three objectives can leave other risks. Reduced motion skips the sweep. WebGL remains confined to the Debt Lab balance. Updated both README screenshots, the orientation diagrams, the guide and the design notes.

The [welcome screen](src/app/Welcome.tsx) follows the existing Shoji reveal and launches any of three browser-only demos in one click. The private path checks the account and opens Data Hub after sign-in. The [guide](src/components/pilot/GuideDrawer.tsx) explains how to read the Datum Rail, links back to Welcome and resets the active demo. Both paths fit the tested 1280 × 720 desktop and 390 × 844 phone. Shorter or narrower screens can scroll vertically.

[AI key settings](src/components/pilot/ByokModal.tsx) are shared by Welcome, Help, Co-Pilot and Data Hub. The active account and anonymous visitor have separate browser keys. Same-tab and cross-tab changes update immediately. Sign-out clears the active account entry. Browser storage is readable by someone with access to that browser profile. Anonymous keys stay until manually cleared.

The [server resolver](src/lib/ai/request.ts) validates personal credentials against fixed destinations before considering server settings. OpenAI uses its [documented chat endpoint](https://platform.openai.com/docs/api-reference/chat/create) at `/v1/chat/completions`. Ollama requires explicit development configuration. The demo stays local. Private chat can answer from verified claims without credentials. PDF mapping returns `BYOK_REQUIRED` when unconfigured. Custom uploads still require a session. A regression caught invalid PDF content returning a provider conflict, and the corrected route now returns HTTP 415 for a mislabelled file.

- `npx vitest run` passed 231/231 and `npm run test:regression` passed 139/139. `npx tsc --noEmit`, `npm run lint -- --max-warnings 0` and `npm run build` passed. The repository scan found no retired Radar references outside historical notes. Git confirmed no changes to `src/engine/` or `IntroReveal.tsx`.
- Checked light and dark screenshots. Fixed a phone label overlap and a JSX lint error. With telemetry open, ten widths from 320 to 1920 px passed channel alignment, datum midpoint and page overflow checks. Nested Escape, reduced motion and the browser console were clean.
- `node tests/browser/orientation.mjs` passed preset launch, two-tab key sync, unsaved connection tests, key masking, nested dialogs, keyboard and backdrop dismissal, navigation and responsive layout.
- `npm run test:browser` passed 23/23 on disposable local accounts, including scoped request headers, key clearing on sign-out, PDF review and company isolation.
- `npm run test:sandbox` passed 21/21 public demo groups, including all six fader and card interactions, the rescue sweep, the debt balance, forecast controls, year selection, Co-Pilot and both exports.

Provider tests used controlled responses. No paid provider, production account, deployment or live Neon write was needed. Node emitted its experimental SQLite notice. The AI SDK warned about the existing generateObject API and the test provider’s structured response support. No TypeScript or ESLint warnings remained. Verification ended locally.

## README · 2026-12-31

Added a [quick start and demo walkthrough](README.md) with light and dark Radar screenshots. Verified installation with Node.js 24 in a fresh clone. The demo ran without a database URL, account or model key. The FY25 figures matched the screens from Survival through the board dossier, including the project exit toggle in Debt Lab. Checked the README links, anchors and images.

## Shoji reveal · 2026-12-31

The [root intro](src/components/pilot/IntroReveal.tsx) uses the current theme and plays once per tab session. If session storage is blocked, the dashboard opens directly. A click or keypress skips the entrance, including before React hydrates. The panels finish on the animation event so a delayed first paint still gets the full 550ms opening.

TypeScript and the production build passed. Chrome verified first load, reload, both themes from 320 to 1280 px, the 750ms line draw, the 800ms fade, the 900ms opening and DOM cleanup. Reduced motion, changing the motion preference during playback, blocked storage, disabled animations, slow stylesheets and delayed hydration all passed without hydration warnings. The existing Node SQLite and Three.js clock warnings remain unrelated to the intro.

## Parity v1.0 · Phase C · 2026-12-31

The public sandbox runs from immutable presets and browser storage. Anonymous visitors can use all six modules, switch companies and years, run a rescue, open Co-Pilot and download live projections without a database session. Private actions check the Better Auth session and company ownership on the server. The Data Hub supports a new empty company, reviewed imports and a confirmed 13-week schedule before enabling analysis. The financial engine was untouched.

The [repository](src/db/repository.ts) uses Neon when configured. Company revisions guard writes, original uploads stay with their owner and deleting an account cascades through its companies. Offline development uses the existing JSON store and local SQLite authentication only when the database URL is absent. [Deployment settings](docs/architecture.md#vercel-configuration) and [.env.example](.env.example) document server configuration.

| Verification | Result |
| --- | --- |
| `npm run db:push` and `npm run db:seed` | Passed against Neon. A repeat push detected no changes. Reseeding left one unowned demo with three statements, one survival profile, five projects, four loans and four covenants. |
| `npx vitest run`, coverage and regression | 200/200 passed across 23 files with zero skips. All 139 additional regressions passed. All six engine files retained 100% statement, branch, function and line coverage. |
| `npx tsc --noEmit`, `npm run lint` and `npm run build` | Passed with zero errors. |
| `npm run test:sandbox` | 21/21 browser groups passed, including the three missions, 3D instruments, fiscal years, isolated state, offline Co-Pilot and reopened PDF and Excel exports. |
| `npm run test:browser` | 22/22 private-workspace journeys passed using disposable local storage and a controlled provider. Login, signup and Data Hub also passed 24 layout checks across two themes and four widths from 320 to 1280 px. |
| `npm run test:production` | The local production server returned HTTP 200 and `db: connected`. Chrome verified Neon signup, company creation, CSV review, original file retention, a confirmed cash schedule, scenario saving, export, sign-out and sign-in. A second account could neither access nor update the first company with a forged selection. |
| Cleanup | The generated Neon accounts and their dependent records were removed. The original local JSON checksum was unchanged. Git ignores both the local store and `.env.local`. |

The production check used a controlled statement extraction. Google OAuth was unconfigured and no live cloud model was used. Node's experimental SQLite warning and AI SDK warnings in provider fixtures were non-blocking. Verification ended on localhost with live Neon. No Vercel deployment was published.

## Financial year dropdown · 2026-12-31

All six public demo modules share a keyboard-accessible FY24, FY25 and FY26 selector. Each company remembers its last selection. Existing FY25 simulations retain their original keys and remain the default for new visitors. Each company and year has independent controls, project decisions, saved scenarios and mission status. The [synthetic snapshots](src/sandbox/years.ts) keep ledger dates and statement periods aligned. Private workspaces keep the current verified period because they have one matched schedule and loan ledger.

The [year checks](src/sandbox/__tests__/years.test.ts) cover all nine company and year combinations, including rescue completion and Co-Pilot citations. The browser check changes years with the keyboard, crosses modules, switches companies, reloads, restores saved scenarios and inspects the exported PDF and workbook. The server recomputes reports using the selected trusted snapshot. An invalid year is rejected.

- All 194 tests and 139 additional regressions passed. Engine coverage stayed at 100% across statements, branches, functions and lines. TypeScript, ESLint and the production build passed.
- All 21 sandbox browser groups passed. Verified light and dark headers, FY24 Co-Pilot citations, and FY26 layouts on all six pages at 15 widths from 320 to 1440 px. The original local store checksum stayed unchanged.

## Final local regression · 2026-12-31

**Fixes verified.** A DSCR just below its covenant now displays enough digits to explain the breach. Resetting a second tab clears stale notices, dialogs and focused slider values. Dismissing the mission bar keeps the selected board proposal. Data Hub rejects malformed previews and keeps the original file for retry. Export controls reject HTML and truncated files and cancel pending downloads on a company switch. PDF labels preserve supported accented characters and wrap long scenario names. No engine formulas, financial records or thresholds changed.

| Check | Result |
| --- | --- |
| `npx vitest run` and `npm run test:coverage` | 183/183 passed. The six engine files reached 323/323 statements, 218/218 branches, 54/54 functions and 279/279 lines. |
| `npm run test:regression` | 139/139 passed in six files. The new matrix covers 5,469 states across all three companies. Six additional report tests verify precision, text and agreement with Co-Pilot. |
| `npm run test:browser` | 22/22 private-workspace journeys passed in Chrome with isolated synthetic files and a local test provider. |
| `npm run test:sandbox` | 20/20 groups passed in Chrome, including manual rescues, cross-tab resets, unavailable or corrupt storage, the 100-scenario limit and recovery from invalid responses. |
| `npm run test:export-load` | 50 workbooks and six PDFs requested concurrently matched the originating visitor and the engine outputs in two separate runs. |
| Microsoft Edge | All 15 manual controls, storage, retry and interruption checks passed in a second Chromium browser. |
| `npx tsc --noEmit`, `npm run lint` and `npm run build` | Passed. The production build generated all 14 routes. |
| Additional local checks | Six routes returned HTTP 200 with an empty data directory. All 90 combinations of six pages and 15 widths from 320 to 1440 px passed. Both instruments remained usable after forced WebGL context loss. |

The SHA-256 hash of `.data/db.json` matched before and after testing. The test servers were stopped. The [regression report](docs/regression.md) lists the reproductions and commands. Private AI tests use controlled responses. The SDK still warns about deprecated `generateObject` and the compatible adapter’s schema support. Live provider quality and physical devices remain untested. The bundled PDF fonts render unsupported characters as Unicode code points. Excel retains the original strings.

## Phase B · 2026-12-31

The [sandbox](src/sandbox/SandboxProvider.tsx) starts with the same baseline on the server and client. It reads validated overlays from `parity:sandbox:v1:<presetId>` after hydration. A preset switch restores its own controls, decisions, saved debt scenarios and mission visibility. Reset deletes that preset’s overlay. The public demo also works without a seeded file. All six modules use the selected case. The [architecture notes](docs/architecture.md) document the public and private boundaries.

| Preset | Initial grade · Day Zero | Rescue grade | Cash unlocked | Week 13 closing cash | Exit cash applied | Debt after | Breaches |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Sample EV & Solar Co. | F · Week 9 | D | ₹100.00 | ₹86.20 | ₹109.50 | ₹1,190.50 | 3 → 0 |
| Kova Consumer Goods | D · Week 10 | C | ₹43.75 | ₹40.16 | ₹45.00 | ₹175.00 | 2 → 0 |
| Verve Precision Mfg | C · Week 11 | B | ₹26.00 | ₹22.88 | ₹285.00 | ₹315.00 | 2 → 0 |

All figures are synthetic and in INR crores. Each [solved plan](src/sandbox/presets.ts) reaches 3/3, survives all 13 weeks, exits every baseline Exit verdict and cures every breach. The monolith and beam level on completion. The inlays, ledger and grade continue to show residual risks.

**Simulation assumptions.** The original debt model holds current liabilities fixed, so a rate cut and principal paydown alone cannot cure the Sample EV current-ratio breach. The sandbox assumes an extension of at least 12 months moves the disclosed scheduled principal beyond the current year. For Sample EV this reclassifies ₹104 Cr, taking the current ratio from 0.88× to 1.0645× without adding cash or reducing principal. Debt Lab and both reports disclose the assumption. A boundary test verifies private scenarios retain the original ratio. Debt service and grade use the engine’s unrounded service calculation. The independent 13-week schedule keeps contractual payments, and only selected exit proceeds fund paydown.

**Isolation and exports.** The demo drawer streams local, cited answers from current results without invoking a provider. Data Hub can preview uploaded documents in memory. It cannot write to a synthetic profile. Private companies retain review, confirmation, AI and GET downloads. Sandbox POST handlers validate the controls and rebuild each report from the identified preset. The writable integration fixtures now explicitly model private companies. New tests cover rejected demo writes.

| Verification | Result |
| --- | --- |
| `npx vitest run`, `npm run test:coverage` | 183/183 passed across 20 files with zero skips. All six engine files reached 100% statements, branches, functions and lines. |
| `npx tsc --noEmit`, `npm run lint`, `npm run build` | Passed with no errors. |
| `npm run test:regression`, `npm run test:browser` | 124/124 regression tests and 22/22 private-workspace journeys passed. |
| `npm run test:sandbox` at localhost port 3000 | All three cases, both live WebGL instruments, mission and reset, cross-preset reload, two independent Chrome contexts, mobile dark mode, offline streaming with citations, saved terms and six parsed downloads passed. No page or console errors. |
| Additional checks | Completed Kova step by step in Chrome from the controls, reloaded its saved scenario, exercised all five prompts and previewed a CSV. Verified 50 simultaneous workbook exports against unique input scenarios. The SHA-256 of `.data/db.json` stayed unchanged. All six routes returned HTTP 200 in an empty runtime directory. All 90 route and width combinations passed from 320px to 1440px. Both blocked and malformed browser storage retained working rescue and reset controls. |

The performance and isolation checks were local. The public demo does not add authentication for real data. Nonblocking Three.js and AI SDK warnings from Phase A remain. The verification server was stopped.

## Phase A · 2026-12-31

- **Identity and shell.** Parity now appears in the Flight Strip, browser titles, dossier preview, PDF and Excel workbook. The [custom P mark](src/app/icon.svg) also serves as the tab icon and appears in the PDF masthead. The [design system](docs/design-system.md) and [Pilot Panel skill](skills/pilot-panel-ui/SKILL.md) describe the two palettes, bronze inlays, typography, frosted Co-Pilot drawer and responsive controls.
- **Demo integrity.** Renamed the display value to **Sample EV & Solar Co. (Demo)** in the seed fixture and local JSON. Reversing that single replacement in memory reproduced the original database SHA-256. All financial values, projects, loans, covenants, identifiers and the `gensol-demo` slug are unchanged. The fixture and JSON matched after the existing validator applied its project verification default. No reseed or push. Of 48 files checked under the engine, database, AI, API and Server Actions, only the approved two test strings in `src/db/gensol-demo.test.ts` changed. Reversing those strings reproduced the test's original hash.
- **[3D instruments](src/components/three).** Radar shares six statuses between interlocking hinoki blocks and keyboard-accessible tiles. Selecting any block focuses and filters its ratio ledger. Debt Lab maps existing loan allocations, debt, DSCR and covenant comparisons to stacked lacquer blocks, a bronze balance and rings. The dynamic client canvas renders on demand with procedural materials, a stable loading frame and CSS alternatives. The balance shadow follows the moving geometry through reset.

| Local check | Result |
| --- | --- |
| `npx vitest run` and `npm run test:coverage` | 153/153 passed. All six engine files retained 100% statement, branch, function and line coverage. |
| `npm run test:regression` and `npm run test:browser` | 124/124 regression tests and 22/22 isolated production browser journeys passed, including seven viewport widths. |
| `npx tsc --noEmit`, `npm run lint` and `npm run build` | Passed. No TypeScript, lint or build errors. |
| Chrome at `localhost:3000` | 32/32 checks passed. All six routes returned HTTP 200 on desktop and mobile in light and dark modes. The SVG tab icon loaded. No console errors, page exceptions, failed responses or hydration errors. |
| Interaction and accessibility | Verified all six HUD labels and ledger filters, Co-Pilot keyboard focus and 14px blur in both themes, reduced motion, disabled WebGL and forced context loss in both instruments. |
| Live performance | Measured canvas draws in Chrome 159 on an RTX 3060 Laptop GPU at 1440 × 960. Rate cut and tenure drags averaged 163.8 and 165.0 FPS in light mode, 162.7 and 164.2 FPS in dark mode. The 95th percentile frame interval was 6.2 ms for all four drags. Performance is hardware dependent. |
| Isolated exit and reset | Exiting Urban Charging Hubs and Battery Assembly Pilot freed ₹109.50 Cr. Applying it reduced debt from ₹1,300.00 Cr to ₹1,190.50 Cr and breaches from three to two. Reset restored the initial KPIs and a pixel-identical image of the balance. |
| PDF and Excel | Both endpoints returned HTTP 200. Parsed the four PDF pages and four Excel sheets. Each had the new Parity and demo names and no legacy brand or company name. |

**Compatibility notes.** The existing cookie names and internal slugs remain stable. Blank import templates retain their old creator metadata in protected `src/ai/ledger.ts`. The production 3D dependency logs a nonblocking `THREE.Clock` deprecation warning. The simulated provider tests also report the existing AI SDK warnings for `generateObject` and structured output. The verification server was stopped after the checks.

## Regression fixes and verification · 2026-12-31

All 29 previously failing checks now pass. The original regression assertions remain in place. Two browser failures covered the same defects as Vitest cases.

| Local check | Result |
| --- | --- |
| `npm run test:coverage` | 153/153 tests across 17 files, including the original 103. All six engine files reached 100% statement, branch, function and line coverage. |
| `npm run test:regression` | 124/124 across four files. Financial boundaries 16, intake and review 69, storage 15, Co-Pilot and reports 24. |
| `npm run test:browser` | 22/22 in headless Chrome against the production build, including the original 21 journeys and a new Devanagari PDF route check. |
| `npx tsc --noEmit`, `npm run lint`, `npm run build` | All passed. |

### Changes verified

- **Debt and Capital.** The engine keeps annual service as a fraction through DSCR comparison and payment rounding. Exact equality now cures the 1.25 breach, and a 3.005 payment rounds to 3.01. Exit proceeds and debt amounts use fixed decimal strings when conversion to a number would lose precision. Capital submits the decision shown in the tab so the repository can reject conflicting edits.
- **Financial periods.** Statement matching checks company, scope, dates and type. Equivalent label spacing preserves the existing row. Conflicting dates cannot replace a verified period. Confirmation rejects a close that would reuse past forecast weeks and keeps the previous profile intact. No replacement forecast is inferred.
- **Document review.** Populated unnamed columns are rejected. Incompatible Excel currency and scale formats require review. Literal percentages retain their scale. The PDF mapper checks metric labels, period, unit, sign and consolidation scope against the source text.
- **Storage.** Original bytes are staged and atomically renamed under the database lock. Failed commits roll back new originals. Re-uploading identical bytes can restore an incomplete original without adding another draft. Cleanup errors after commit are retried separately.
- **Co-Pilot and reports.** Candidate claims are scoped to complete names and verified maturities. Ambiguous names are declined. Multiple facilities at a lender remain available. The dossier retains distinct reviewed locations and uses only the selected statements. Local Noto Sans Devanagari supports visible and searchable company names in the PDF.

### Scope and remaining limits

Verification used disposable stores, synthetic data and a loopback model with controlled responses. No live model, cloud provider, hosted database or multi-user deployment was tested. The demo file retained its original SHA-256. No seed, migration or database push was run.

Unrecognized ledger wording can produce the missing-data response. Ambiguous PDF labels need review or remapping. The current Data Hub has no editor for a new 13-week schedule. A new period with an incompatible schedule stays in review. An abrupt writer exit or persistent filesystem error can still leave a lock requiring local recovery. The SDK reports warnings for `generateObject` and unsupported schema formatting on the simulated provider. Server-side validation remains active.

## Initial post-MVP regression · 2026-12-30

- The existing 103 tests passed across 15 files with 100% coverage on all four engine measures. TypeScript, ESLint and the production build passed.
- Added separate, repeatable test commands with ordinary failing assertions. `npm run test:regression` passed 98 of 124 cases. `npm run test:browser` passed 18 of 21 Chrome journeys. Two browser failures overlap the Vitest results. [Reproduction steps and priorities](docs/regression.md) cover the failures.
- The initial run exposed stale annual forecasts in both exports, conflicting reporting dates, incorrect covenant outcomes, overwritten project decisions, unrelated Co-Pilot answers and incomplete originals after a failed upload. The initial pass changed tests, test tooling and documentation only.
- Used temporary local repositories, synthetic companies and a loopback AI provider. No live inference, Neon or cloud persistence was tested. The original demo database retained the Phase 1 checksum.
- Remediation and rerun results are recorded above. No new feature phase was started.

## Phase 4 · 2026-12-30

- [Data Hub](src/app/data/page.tsx) supports company profile edits, five distress signals, drag-and-drop uploads, downloadable loan and project templates, source-level review, corrections and explicit confirmation. [The repository](src/db/repository.ts) scopes reads and writes to the selected company, checks the reviewed revision, and publishes approved changes and audit entries together.
- [Ledger parsing](src/ai/ledger.ts) uses ExcelJS with no model calls. [PDF mapping](src/ai/pdf.ts) checks searchable text using unpdf, preserves page and line evidence, then validates the requested `generateObject` output with strict Zod schemas. Missing values remain blank. Failed mapping can retry from the retained text. Only reviewed values enter the engine.
- New projects have a verification flag. Pre-Phase 4 local projects load as confirmed. Loan imports match by lender and maturity, projects by name. Confirming a loan ledger uses the engine's displayed principal sum as reviewed debt. Matching projects retain their decisions. Confirmed closing cash feeds Survival.
- The [AI client](src/ai/client.ts) supports Ollama, Groq and OpenRouter through configuration. The [Co-Pilot route](src/app/api/copilot/route.ts) supplies company-scoped verified evidence and engine results, validates the model's selected claim IDs and streams only supported answers with server-rendered citations. The drawer and uploader report connection problems without disabling other modules.
- The [Dossier](src/app/dossier/page.tsx) shares one [report snapshot](src/reports/dossier.ts) with the PDF and Excel renderers. Saved terms are recalculated against the current verified profile. The latest saved scenario is selected by default, with the verified baseline available. The survival schedule excludes unsaved stress settings. Downloads reject a stale preview revision.

### Verification completed

- `npx vitest run` passed **103 of 103** tests across 15 suites. `npm run test:coverage` passed with 100% statements (307/307), branches (210/210), functions (50/50) and lines (263/263) across the six engine files.
- `npx tsc --noEmit`, `npm run lint` and `npm run build` passed. Chrome loaded `/data` and `/dossier` with HTTP 200, zero console or hydration errors and local ledger scrolling on narrow screens. Checked light and dark modes and viewport widths from 320 to 1440 pixels.
- Both Excel templates and both export routes returned HTTP 200 with attachment headers. The demo PDF at `/api/export/pdf` rendered as four A4 pages. The workbook at `/api/export/excel` reopened with `01_Health_Summary`, `02_13Wk_Survival`, `03_Project_Portfolio` and `04_Debt_Restructuring`.
- An isolated production browser test saved the intake, imported a CSV loan, corrected principal from ₹45 Cr to ₹55 Cr and verified the change stayed out of Debt Lab until confirmation. A project imported from the XLSX template then released ₹32 Cr on exit. The saved restructuring scenario, PDF and workbook agreed on ₹1,323.00 Cr outstanding and ₹24.14 Cr monthly service. The original gitignored database retained its Phase 1 hash.
- A live local Ollama check returned ₹1,300.00 Cr with the FY25 demo balance sheet citation. The documented default model was absent on this machine, so the gitignored `.env.local` selects the installed `qwen3:4b`. A cold start exceeded the initial timeout. The client now allows additional local startup time.
- Real PDF bytes and mocked model responses exercised extraction, a failed mapping, retry, source matching, inline corrections and promotion. Automatic command review blocked a separate live PDF mapping test. Groq and OpenRouter configuration, provider failures and stream validation used mocks. No cloud inference was run.

### Operating limits

This is a local, single-user MVP. Keep data access behind `src/db/repository.ts`. The original files and local JSON remain under gitignored `.data/`. Better Auth, multi-user membership enforcement, managed object storage and Neon deployment remain outside this release. No database push ran. See [the architecture notes](docs/architecture.md) for provider setup, file limits and supported formats. AI SDK 7 marks the requested `generateObject` API as deprecated. It remains functional in the pinned release.

## Phase 3 · 2026-12-30

The [Pilot Panel](src/app/layout.tsx) opens at `/radar`. The Flight Strip shows the verified baseline while the active module shows its simulation. The Switchboard displays critical alerts and collapses into a mobile menu. The Co-Pilot drawer supports ⌘K, Ctrl+K and Escape. Suggested prompts show a preview notice and send nothing.

- [Workspace](src/lib/workspace.ts) loads one company snapshot through [the repository](src/db/repository.ts), defaulting to `gensol-demo`. Analysis uses verified, matching consolidated statements and reconciled loan balances. The local adapter still uses the gitignored `.data/db.json`. No Neon connection or database push was required.
- [Radar](src/app/radar/page.tsx) shows six health indicators, prioritized actions and 16 ratios with formulas. [Survival](src/app/survival/page.tsx) shows the 13-week curve, stress controls and weekly balances. Cash unlocked in Survival remains in the runway simulation.
- [Capital](src/app/capital/page.tsx) separates engine recommendations from selected decisions. The [decision action](src/app/actions/capital.ts) validates changes, persists each change with an audit entry and refreshes affected routes. WACC sensitivity stays local.
- [Debt Lab](src/app/debt/page.tsx) can apply selected project exit proceeds once. The [save action](src/app/actions/debt.ts) validates inputs, recomputes the impact under the repository write lock and rejects stale results. Restoring a scenario recalculates against the current verified profile and current exit selections.

### Verification completed

- `npx tsc --noEmit`, `npm run build` and `npm run lint` passed. `npm run test:coverage` passed **75 of 75** tests across 10 suites. All six engine files have 100% coverage of statements (305/305), branches (210/210), functions (48/48) and lines (261/261).
- The development server returned HTTP 200 for `/radar`, `/survival`, `/capital` and `/debt` on desktop and mobile. Chrome reported zero console, hydration or page errors. Verified the root redirect, light and dark modes, mobile navigation, keyboard focus restoration, quick prompts, formula tooltips, filters, sliders, precise inputs and resets. Checked page widths from 320 to 1920 pixels at 12 sizes. Wide ledgers scroll locally.
- Starting at week 9 for Day Zero, two days each of AR tightening and inventory reduction plus one day of AP extension released ₹15.50 Cr. The adjusted curve had no shortfall within 13 weeks. Reset restored the original baseline.
- In an isolated production build test, exiting Urban Charging Hubs and Battery Assembly Pilot released ₹109.50 Cr. Applying the proceeds with a 175 bps cut and 12-month extension reduced debt to ₹1,190.50 Cr and monthly service to ₹20.95 Cr. Debt to equity moved from 3.25× to 2.98×, curing one breach. The scenario saved, reloaded, restored and reset successfully. The original demo retained its Phase 1 SHA-256 hash.

### Phase boundary

Data Hub and Dossier are navigation previews. Document ingestion, human confirmation, grounded Co-Pilot answers and exports remain pending for Phase 4. Keep future reads and writes behind `src/db/repository.ts`. The local company selector does not provide multi-user authentication.

## Phase 2 · 2026-12-30

Implemented pure TypeScript calculations with an isolated 40-digit Decimal configuration. Money rounds to two decimal places and ratios and percentages to four at the DTO boundary. Undefined ratios are null. Classifications and covenant checks use unrounded values. The [financial math skill](skills/financial-math-engine/SKILL.md) records the formulas, six indicator bands and A–F scoring policy.

| Suite | Engine tests passed | Main checks |
| --- | ---: | --- |
| [Ratios and decimal guards](src/engine/__tests__/ratios.test.ts) | 10 | Healthy and demo scorecards, grade boundaries, zero denominators, negative equity, missing OCF |
| [Red flags](src/engine/__tests__/red-flags.test.ts) | 5 | Critical-first ordering, evidence and action routes, negative and declining margin, precision boundaries |
| [Survival](src/engine/__tests__/survival.test.ts) | 14 | 13-week ledger, delayed receipts, liquidity release, exact-zero and negative balances |
| [Capital](src/engine/__tests__/capital.test.ts) | 11 | Five-year NPV, Newton–Raphson IRR, ROI and ROIC, decisions and selected exit proceeds |
| [Debt](src/engine/__tests__/debt.test.ts) | 11 | Cash handoff, highest-rate-first repayments, term changes, payoff, covenant equality and cures |

### Verification completed

- `npx vitest run` passed **67 of 67** across nine suites with zero skipped. The five engine suites account for 51 tests and the existing four suites account for 16.
- `npx tsc --noEmit` and `npm run lint` passed with zero errors.
- `npm run test:coverage` passed the four 100% gates across six production files. V8 counted 294/294 statements, 208/208 branches, 42/42 functions and 252/252 lines.
- The [shared demo fixture](src/fixtures/gensol.ts) supplies both the seed and engine tests. No engine file imports database, React or AI modules. The local data file's hash is unchanged. No UI, server actions or database deployment were added in this phase.

### Demo results and calculation choices

- FY25 scores **F**. Current ratio is 0.88×, D/E is 3.25× and free cash flow is −₹115 Cr. Phase 2 specifies EBITDA-based interest coverage (1.75×). DSCR is 0.6556× using ₹225 Cr OCF and ₹343.20 Cr annualized payments. Use EBITDA less capex only if OCF is missing. The Phase 1 historical EBIT and CFADS checks below use different bases.
- Day Zero is the first strictly negative weekly close. The demo reaches −₹1.20 Cr in week 9 and finishes at −₹13.80 Cr. Two days each of AR and inventory improvement and one extra AP day release ₹15.50 Cr once in week 1. That scenario finishes at ₹1.70 Cr without a shortfall.
- At 12% WACC, two projects receive Continue, one Review and two Exit. Only selected exits release cash. Selecting both recommendations makes ₹109.50 Cr available. The project ledger lacks NOPAT and average invested capital, so the demo identifies ROIC as a pre-tax cash proxy. The engine accepts reported figures for an after-tax calculation.
- A ₹150 Cr paydown, 200 basis point cut and 12-month extension reduce debt to ₹1,150 Cr. D/E falls to 2.875× and cures the 3.0× ceiling. DSCR remains below 1.25× at 0.9419×. Excess cash is returned unapplied. An unavailable covenant value is marked for review with the reason `unavailable` under the binary pass/breach contract.

## Phase 1 · 2026-12-30

Initialized a local Git repository and the Next.js App Router project. The home page reads the demo through [the repository](src/db/repository.ts). The [local store](src/db/local-store.ts) validates data before replacing a file and rejects concurrent writes. The project uses `.data/db.json` with no database credentials. The [Drizzle schema](src/db/schema.ts) and optional Neon client are ready for a later migration. No Neon connection, SQL deployment or `db:push` was attempted.

### Schema and seed counts

All 91 columns were checked against the Phase 1 brief and [schema documentation](docs/schema.md). These are local records for the single `gensol-demo` company.

| Drizzle table | Local collection | Columns | Seed rows |
| --- | --- | ---: | ---: |
| `companies` | `companies` | 9 | 1 |
| `uploaded_documents` | `uploadedDocuments` | 8 | 0 |
| `financial_statements` | `financialStatements` | 22 | 3 |
| `survival_profiles` | `survivalProfiles` | 7 | 1 |
| `projects` | `projects` | 15 | 5 |
| `loans` | `loans` | 10 | 4 |
| `covenants` | `covenants` | 5 | 4 |
| `scenarios` | `scenarios` | 6 | 0 |
| `audit_logs` | `auditLogs` | 9 | 0 |
| **Total** | | **91** | **18** |

The [synthetic FY25 fixture](src/db/gensol-demo.ts) uses INR crores. It has one verified consolidated balance sheet, income statement and cash flow statement, plus four verified loans. Opening cash is ₹18.50 Cr. The 13-week schedule first closes below zero in week 9 at −₹1.20 Cr. Two projects meet their targets and three fall short.

The current ratio is 0.88× and free cash flow is −₹115 Cr. DSCR is about 0.72× against a 1.25× floor. The requested debt-to-equity above 3.2× necessarily breaches the 3.0× ceiling. The fixture keeps both requirements at 3.25× and 3.0×. Interest coverage at 1.15× against a 1.10× floor supplies a separate near-breach.

### Verification completed

- Two consecutive `npm run db:seed` runs produced identical bytes. SHA-256 was `62E47AB3D2FB41488F851A554C43003B283DB2468EB9B378977697549629BF5E`.
- `npx tsc --noEmit`, `npm run build` and `npm run lint` passed. The production home page returned HTTP 200 with the loaded demo. Git ignores the data file and the final Next.js output traces exclude it.
- `npm test` passed 16 tests across four files covering schema metadata, optional environment configuration, seed integrity, company isolation, verification filters and failed writes.
- The local override excludes `npm run db:push` from this gate. No production financial engine or dashboards were implemented.

## Phase 0 · 2026-12-30

- [Agent instructions](AGENTS.md) route work to the [architecture](docs/architecture.md), [design system](docs/design-system.md) and [schema](docs/schema.md).
- The four skills cover [financial math](skills/financial-math-engine/SKILL.md), [Pilot Panel UI](skills/pilot-panel-ui/SKILL.md), [AI grounding](skills/ai-grounding/SKILL.md) and [module construction](skills/module-builder/SKILL.md).
- The workspace started empty. No app, package manifests, credentials, live database, seed data or application tests were created in this phase.
- **Revised brief.** The documented pipeline now uses `exceljs` and `unpdf` locally before AI text mapping. A shared OpenAI-compatible adapter supports Ollama, Groq and OpenRouter. The same verification and citation rules apply to each provider.

### Checks completed

- The skill-creator validator passed for all four skill directories. All 40 local Markdown links resolve, and every file is reachable from the agent instructions.
- Compared the nine tables and 82 field entries against the brief and checked the seven design colors. All matched.
- Reviewed the documented responses to unreadable PDFs, forged verification, local timeouts, unrelated citations and provider selection. Added a check for stale cloud endpoints when switching to local inference. Live provider tests remain pending.
- Walked through a delayed receipt, duplicate exit ID, excessive principal allocation and missing CFADS using the written rules. Clarified the treatment of settlement dates and over-allocation. This was a documentation review. Executable financial tests begin in Phase 2.

## Decisions carried forward

- **Future integration.** Resolve how to store reviewed project schedules, funding assumptions, repayment terms, covenant definitions, source history and baseline revisions. Define company membership for Better Auth before multi-user use. Keep the local adapter until a migration is requested.
- **Cash allocation.** Only selected project exits fund the Phase 3 debt paydown. Any future allocation from Survival must also reduce the cash retained in the weekly forecast.
- **Later integration.** Select managed private storage and verify the intended cloud model before any hosted deployment. Keep the demo usable without provider credentials.
