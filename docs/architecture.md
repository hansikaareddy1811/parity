# Parity Turnaround OS · Architecture

Parity connects six modules through a verified company profile. [Progress](../progress.md) records the implementation and verification results. A saved debt scenario can be selected for the preview and both downloads. In private workspaces, unsaved sensitivity controls stay in their module.

## Public demo sandbox

The default demo can run without a data file. A company marked `isDemo` gets one of three immutable [case studies](../src/sandbox/presets.ts). The server and first client render use the clean Sample EV FY25 baseline. The [yearly snapshots](../src/sandbox/years.ts) add synthetic FY24 and FY26 closes for each company. These are illustrative annual cases. Their facilities, monthly instalments, project identities and working-capital assumptions recur. Financial statements, opening cash, loan balances, core project results and the dated 13-week schedule belong to the selected close.

After hydration the browser restores `parity:sandbox:v1:active` and the selected year per company from `parity:sandbox:v1:year:<presetId>`. FY25 retains the original `parity:sandbox:v1:<presetId>` key. FY24 and FY26 append the year to that key. Tabs can compare different years, with controls, project choices, saved terms and mission dismissal synchronized for matching company and year. Reset clears just that combination. If storage is blocked the controls remain usable in memory.

[computeSandbox](../src/sandbox/compute.ts) passes the merged projects and verified statements through the same pure preparation and engine functions used by the private workspace. The confirmed 13 weeks keep their contractual debt schedule. 02 SURVIVAL uses the restructured schedule only when a visitor selects it. Only explicit project exits fund optional debt paydown. Mission and report verdicts use 12% baseline WACC. The Capital sensitivity slider is a temporary comparison. Saved debt terms are replayed with current project decisions.

For these synthetic cases, the projection assumes that an extension of at least 12 months moves the disclosed scheduled principal out of current liabilities. This changes the current ratio without creating cash or reducing total debt. The Debt Lab and dossier identify that assumption. The private debt model keeps the original liability split. A solved mission levels the debt balance and briefly sweeps the Radar faders upward before they settle at the measured values. The grade and status colors continue to report the calculated bands, including residual leverage risk.

Demo Co-Pilot maps prompts to cited local engine results without a provider call. Its history adds a comparison-only FY23 close and ends at the selected year. Demo imports use an explicit preview request, parse in memory and return unconfirmed cells for viewing only. Profile edits, confirmations, normal uploads and retries, project writes and scenario writes reject the demo at the server boundary. Anonymous visitors are prompted to sign in before any upload or preview. The browser sends the active projection to the export POST routes. Each handler validates the controls, company identifier and year, then recomputes the report from its own matching snapshot. Requests from older clients without a year default to FY25. GET continues to use the repository. Private files and real profiles require a separately secured workspace.

Run `npm run test:sandbox` with a production server on localhost port 3000 and Chrome installed. This checks two browser contexts, all three cases, mobile controls, the Co-Pilot stream, six files and the unchanged database hash.

## Account boundary and storage

The public demo is rendered from immutable presets. No session cookie means no database query. Account pages use Better Auth with email and password, plus Google when both credentials are configured. [Session resolution](../src/lib/session.ts) uses the server's request headers. The company cookie selects among companies owned by that session. An expired session or another user's identifier cannot grant access. A new company starts empty. Statements, loans and projects can be confirmed in stages. The first schedule takes opening cash and the close date from a confirmed balance sheet. Each module opens as soon as its own records are verified. [prepareProfile](../src/lib/prepare-workspace.ts) always returns a workspace with a readiness state for each of the six records. [Partial scoring](../src/engine/partial.ts) masks every ratio, pillar and covenant whose source is missing, and a grade needs all six pillars. The sandbox still requires a complete profile through `prepareWorkspace`.

When `DATABASE_URL` is set, [Neon storage](../src/db/neon-store.ts) uses Drizzle over Neon HTTP. A scoped batch reads the company's revision and matching children, including covenants through owned loan IDs. Each mutation compares and advances that revision inside the same transaction as data changes, source documents and audit entries. A stale write rolls back the batch. A database error never switches to local storage. The seed replaces only the unowned synthetic demo with the expected identifier and slug.

With no database URL, private financial data uses JSON and Better Auth uses a local SQLite file in `.data/`. Set a local auth URL and a stable secret. Local authentication requires Node.js with `node:sqlite` support. Use this mode only on a writable development machine.

## Vercel configuration

Use the Next.js Node runtime with `node:sqlite` support. Set `DATABASE_URL` to the Neon connection string, `BETTER_AUTH_URL` to the public HTTPS origin and `BETTER_AUTH_SECRET` to a stable, randomly generated secret of at least 32 characters. Keep these values server-side. Use separate credentials for preview deployments. Both Google variables in [.env.example](../.env.example) are optional. For Google sign-in, register `/api/auth/callback/google` on the same origin. The public sandbox needs no model credentials.

Apply `npm run db:push` against the target database before enabling private accounts. Keep `npm run db:seed` outside the build because it resets the synthetic database fixture. The browser presets are bundled independently. Check `/api/health` for HTTP 200 and `db: connected`. A response of `local-fallback` means the deployment is missing its database URL.

Run `npm run test:production` only against the local production server with `BETTER_AUTH_URL=http://localhost:3000` and a test Neon database. Chrome creates temporary accounts, checks isolation and persistence, then deletes those accounts and their dependent records.

## Local file integrity

The App Router and the seed command use `src/db/repository.ts`. Its local adapter reads the gitignored `.data/db.json` through `src/db/local-store.ts`. The local schema validates rows, references and uniqueness before writes. A writer takes an exclusive lock, updates a copy and renames the completed temporary file on the same volume. A second writer must retry after the lock is released. A missing file represents an empty database. An invalid file stops the operation.

Run `npm ci`, `npm run db:seed` and `npm run dev` from the project root. The synthetic demo uses INR crores throughout. The seed resets the demo and its dependents while preserving unrelated companies. Use this writable, single-machine store only for local development.

In local mode private originals are stored under the gitignored `.data/uploads` directory. In Neon mode the original bytes are kept separately in `document_originals`. Legacy unowned records are not assigned to a visitor.

Imports acquire the database lock before publishing an original. The local store stages and flushes its bytes, renames it on the same volume, then commits the validated metadata. A failed database write removes a newly published file. Replaying identical content verifies the stored bytes and can restore a damaged copy without creating a second review. Cleanup failure after the final database rename cannot turn a committed write into a reported failure. Persistent lock errors and an abrupt process exit can still require local recovery.

The browser sends the decision displayed in Capital along with its replacement. The repository checks the expected decision inside the write lock. A covenant edit sends the limits it replaces and an allocation plan sends its revision, so neither can overwrite a change made in another tab. Debt Lab independently checks available proceeds and recalculates the preview at save time.

## System boundaries

| Location or service | Responsibility |
| --- | --- |
| Next.js 16.5 App Router, TypeScript, Turbopack | Server-render the shell and authorized baseline. Client components manage interactions and render engine results. |
| Tailwind CSS v4, Radix UI, Recharts and SVG | Implement the [Pilot Panel](design-system.md) with accessible controls, charts and gauges. |
| Better Auth on Neon PostgreSQL | Self-host sessions. Check company access at every read, write, upload, chat and export boundary. |
| `src/db/schema.ts` and Drizzle ORM | Define the [nine domain tables](schema.md), constraints and migrations. Assemble verified inputs and provenance within the authorized company. |
| Cloudflare R2 or Neon Object Storage | Keep originals private. Persist an object reference. Issue time-limited access only after authorization. |
| Document parsers | Read Excel and CSV deterministically with `exceljs`. Extract PDF text on the server with `unpdf`, with `pdfjs-dist` in the browser as fallback and viewer. Preserve text, units and page, row or cell locations independently of the model. |
| `src/ai/` | One provider-agnostic Vercel AI SDK adapter for mapping parsed text to strict Zod drafts and answering Co-Pilot questions from cited, verified evidence. |
| `src/engine/` | Pure `decimal.js` calculations, rules and scenario composition. No database, network, model, browser, environment, clock or random reads. Test with Vitest. |
| Server Actions and route handlers | Validate inputs and access, call the engine, persist reviewed changes transactionally and deliver streams or files. Derive actor and scope from the authenticated request. |
| `@react-pdf/renderer` and `exceljs` | Render a board PDF and multi-tab workbook from one snapshot. Use the same engine values and assumptions the user reviewed. |

## Provider configuration

The [resolver](../src/lib/ai/request.ts) accepts a complete browser credential first, then the selected server provider. Browser requests can select a provider and model but cannot set a destination. Redirects are refused. Only explicit development configuration enables local Ollama. The sandbox answers in the browser. A verified workspace without a provider uses its own deterministic evidence for chat and requires a key before PDF mapping. Spreadsheet parsing stays independent.

| Provider | API base | Default model |
| --- | --- | --- |
| Groq | https://api.groq.com/openai/v1 | `llama-3.3-70b-versatile` |
| OpenRouter | https://openrouter.ai/api/v1 | `meta-llama/llama-3.3-70b-instruct:free` |
| OpenAI | https://api.openai.com/v1 | `gpt-4o-mini` |
| Gemini | https://generativelanguage.googleapis.com/v1beta/openai | `gemini-2.5-flash` |
| Ollama (development server only) | http://localhost:11434/v1 | `gemma4:26b-a4b` |

The [browser key](../src/lib/byok.ts) is stored in plain browser storage under a user ID or the anonymous scope. Anyone using the same browser profile can inspect that storage. Clear anonymous keys manually on shared machines. Sign-out clears the current account key. Test requests relay unsaved credentials through Parity to the selected provider with a short synthetic prompt. Verified chat sends the question and relevant verified evidence. PDF mapping transmits selected text. Visual OCR transmits one rendered page image per request, only after the user chooses the pages. Never log the request headers. Test requests time out after 15 seconds, chat after 45 seconds, and mapping and page reading after 90 seconds.

The PDF mapper uses `generateObject` with strict Zod validation and source matching.

## Reading a PDF

Each stage runs only for pages the previous one could not read. The server never accepts browser text for a page it could read itself.

1. **Digital text.** The server extracts each page with `unpdf` and [scores it](../src/lib/document-reading.ts) as good, scattered, sparse, garbled or empty. A clean document goes straight to mapping. Otherwise the upload returns `needs_reading` with the weak pages, before anything is stored or sent to a model.
2. **PDF.js.** The [browser module](../src/lib/pdf-browser.ts) opens the same file with `pdfjs-dist`, character maps and standard fonts, then rebuilds table rows from text positions. It measures image coverage to separate a scan from a blank page.
3. **Visual OCR.** Scanned pages wait for a decision. The browser renders each chosen page to a 16-level grayscale PNG, up to 2,000 px and 3 MB, and posts it to `/api/upload/ocr`. One import reads up to 12 pages. A text-only model returns `VISION_REQUIRED` and the panel offers Gemini, OpenAI, manual entry or continuing without those pages. Confidence for text read from an image is capped at medium.

`scripts/pdf-assets.mjs` copies the matching PDF.js worker, character maps, fonts and decoders to `public/pdfjs` before `dev` and `build`. The library is imported only inside browser events and effects.

The [normalization layer](../src/lib/document-normalization.ts) reads the unit, scope and column years from the headings above each figure. It converts to INR crores at two decimals and picks the amount in the matching year column. If the number of amounts and column headings differ, the field stays empty for review. A conflicting unit, scope or year is rejected rather than resolved. Foreign currency rejects the record.

## Uploads and downloads

- `POST /api/upload` accepts one file at a time, up to 10 MB. XLSX and UTF-8 CSV use the same columns as the downloadable XLSX templates. Use one ledger sheet, at most 500 rows, INR crores, percentage points and ISO dates. XLSX expansion is limited to 24 MB. Formula cells need review.
- Statements can be digital or scanned, in rupees, thousands, lakhs, millions or crores. PDFs can contain up to 500 pages. Mapping uses the selected text with page and line IDs and a 100,000 character prompt limit. A longer report is narrowed to its titled statement pages, or to a page range entered at upload. A mapping failure can be retried from the saved evidence without reading any page again.
- Vercel Functions reject request bodies over 4.5 MB before the application runs, below the 10 MB application limit. The importer then asks for a smaller file with only the statement pages.
- `GET /api/documents/[id]` streams an original PDF to its owner for the review viewer.
- The review queue lists the file, row, field, source, confidence and proposed value. Saving corrections only changes the draft. Confirming publishes every reviewed record in the selected document atomically. The monthly loan ledger, survival schedule and annual statements retain distinct time bases.
- `GET /api/export/pdf` and `GET /api/export/excel` default to the debt scenario in the turnaround plan, then the latest saved scenario, then the verified baseline. The preview sends its `scenarioId` and `revision` on download. A mismatched revision returns HTTP 409 so the user can refresh the report.
- The PDF route uses the bundled Noto Sans Devanagari TrueType font for Devanagari names. Use Node 22.14 or newer for package discovery. The font is loaded locally on demand.

## From documents to decisions

1. **Intake.** In 00, collect company details and any combination of high debt, loan repayment stress, cash crunch, heavy capex and asset sales. Accept drag-and-drop annual reports, balance sheets, income statements and cash flow statements. Offer Loan Ledger and Project Ledger templates in Excel and accept corresponding CSV files.
2. **Parse and map.** Check file type, size and company access on the server. Store the original privately. Parse XLSX cells and CSV rows with `exceljs` or extract per-page text with `unpdf`. If a page has no usable text, follow the [reading stages](#reading-a-pdf). Send only relevant text with source identifiers to the configured mapper. Check the returned JSON against Zod, match every proposed value to its source and stage it with `is_verified: false`. A failed import leaves the approved baseline intact.
3. **Review & Confirm.** Show proposed values alongside their exact sources, periods, units, missing fields and conflicts. Validate corrections and atomically publish the selected records with audit entries. Follow the [promotion rules](schema.md) even for tables without a verification flag. Keep retries safe and reject stale review submissions.
4. **Assemble.** Select a consistent reporting period and scope across verified statements, schedules, projects and loans. Resolve duplicate fields once, flag disagreements and retain provenance. Pass decimal strings and explicit dates to the engine. A missing dependency disables only the results that require it.
5. **Simulate.** Pair an immutable baseline with the selected assumptions. Run the same pure functions for interactive previews and server recomputation. Discard late responses for old assumptions. Persist only server-computed impact, with the baseline revision and calculation version. Require recomputation if either changes.
6. **Explain and export.** Give Co-Pilot only authorized evidence and traceable engine outputs. Validate claims before streaming them. Generate both export formats for the same revision. Identify the company, period, currency, scenario assumptions, source references, unavailable metrics and demo status.

## Module contracts

| Route | Reads | Produces |
| --- | --- | --- |
| 00 · Data Hub | Intake, documents, templates and reviewer edits | Verified baseline and audit trail |
| 01 · Diagnostic Radar & Co-Pilot | Verified profile and approved rules | Six health indicators, ratios and red flags. Each Problem → Financial Evidence → Business Impact → Recommended Action links to 02, 03 or 04 |
| 02 · Survival & Cash Unlock | Starting cash, 13 confirmed weeks, verified loans and run rate, actual weeks, the selected debt plan, working capital balances and stress inputs | A 4, 13, 26 or 52-week forecast with a source for each figure, first cash shortfall, actual vs. forecast, and cash released by receivables, inventory and payables |
| 03 · Capital Allocation Optimiser | Verified portfolio, proposed projects, budget, cash reserve, risk limit, WACC and exit terms | Investment totals, performance counts, project metrics, the five-year verdict, risk- and liquidity-aware recommendations, an allocation plan and selected exit proceeds |
| 04 · Debt & Covenant Lab | Loan terms, collateral, covenant definitions, allocations from 02 and 03, common terms and terms by lender | Maturities and lender exposure, debt service, monthly cash flow, DSCR and covenant status before and after, lifetime interest, fees and a four-column scenario comparison |
| 05 · Turnaround Dossier | One reviewed snapshot of 01–04 | PDF and workbook with eight sections: executive summary, survival plan, projects, debt and lender proposals, historical trends, top five risks, 30/60/90-day action plan and source documents |

## Capital planning

The five-year model in [capital.ts](../src/engine/capital.ts) is unchanged and still produces each ledger project's Continue / Review / Exit verdict. Co-Pilot and the dossier cite that verdict. Two engine files sit beside it.

- [investment.ts](../src/engine/investment.ts) values a proposed project over its own life, from yearly cash flows, construction time, tax, depreciation, working capital and a residual value.
- [allocation.ts](../src/engine/allocation.ts) tests every combination of up to 12 proposals against the budget, cash reserve and risk limit. It also compares keeping each ledger project with selling it.

Proposals and limits are assumptions. A private workspace saves one plan per company as a `scenarios` row, and the demo keeps it in the browser. The plan never enters `projects` or the exit proceeds. It starts from verified closing cash and sets aside the capex that continuing projects still need. Prepayments and fees in the turnaround plan's debt terms are deducted first. In a private workspace those terms are the scenario selected in 02 SURVIVAL, or the live terms while Debt Lab is open.

## Forecast and turnaround plan

[forecast.ts](../src/engine/forecast.ts) builds the weekly forecast. The database still holds exactly 13 confirmed weeks. A shorter horizon shows the first of them. A longer one adds average weeks from the verified income statement and dated repayments from the loan ledger. Each figure is tagged **Contractual**, **Historical Avg** or **User Approved**. Prefill replaces only the figures that verified records can supply and leaves the rest as confirmed.

Closing a week stores its actual receipts and outflows beside the forecast it had at that moment. The forecast then starts from the actual closing cash one week later. Reopening the last week restores the earlier forecast.

[turnaround-plan.ts](../src/engine/turnaround-plan.ts) keeps one pool for every one-time cash decision.

| Adds cash | Uses cash |
| --- | --- |
| Verified closing cash | Exit costs |
| Proceeds of projects marked Exit | Debt Lab prepayments and fees |
| Working capital released in 02 | Capex of continuing projects, approved proposals and budgeted proposals still waiting for cash |

A pool below the minimum reserve or below zero shows the **Cash Allocation Conflict** banner in 01, 03 and 04 with the exact shortfall. A company already below its reserve has no conflict until a plan claims cash. [turnaround.ts](../src/lib/turnaround.ts) feeds the same pool to the Radar summary, the Datum Rail, the saved plan and the dossier. The combined plan always pays the restructured terms. The debt switch in 02 changes that page's forecast only.

02 SURVIVAL can look at four weeks. Other modules use at least 13, so a short view cannot hide a later shortfall.

## Lender terms and covenants

[planFacilities](../src/engine/debt.ts) resolves the terms of every loan. A lender with its own entry in `facilities` ignores the common rate cut and extension. Agreed prepayments and fees use exit proceeds first and company cash second. Any proceeds left repay the highest original rate. [repayment.ts](../src/engine/repayment.ts) prices moratoriums, interest-only periods and balloons. [restructuring.ts](../src/engine/restructuring.ts) adds lifetime interest and compares the baseline, each lever on its own and the full plan. Without `facilities` every earlier result is the same.

The four covenant types share one [rule table](../src/lib/covenants.ts) across the editor, the ledger template, the parser and storage. A covenant can be typed in 00 DATA or 04 DEBT LAB, or imported with the loan ledger. Both routes write the same rows with an audit entry. The first covenant switches the company from **Covenants not assessed** to live tests.

## Historical trends

Statements are unique by company, period, type and scope, so confirming another year adds rows and never replaces a different close. The newest verified period is active. [prepareProfile](../src/lib/prepare-workspace.ts) also returns `history`, every verified period with the record behind each statement. [analyzeTrends](../src/engine/trends.ts) compares up to five full-year closes. Part years are left out and a missing year breaks the year-over-year chain.

The loan ledger is a snapshot of the active close. DSCR and the grade for an earlier private year therefore test that year's cash against the current repayments, and the screen says so. Debt uses the reported balance sheet figure in every year. The latest grade uses the governing debt, so it matches Radar.

## Co-Pilot answers

Broad and follow-up questions take a deterministic path. [copilot-intent.ts](../src/ai/copilot-intent.ts) reads only the wording and [copilot-brief.ts](../src/ai/copilot-brief.ts) composes the answer from verified records and engine results. No provider is called. A question about one figure continues to the claim selection path, where a configured model can choose among verified claims.

The private client sends up to four earlier questions in `earlier`, never answers. They resolve references such as "that loan" and supply no figures. An answer can propose Debt Lab terms or a project to review. Links resolve through a fixed table, terms are validated against the current ledger, and nothing is saved until the user saves a scenario or selects an exit.

## Scenario integrity

- A recommendation in 03 has no cash effect. A selected Exit makes its liquidation proceeds available to 04 once. Reversing the decision removes the source. A working capital release in 02 follows the same rule.
- Track the source, amount, availability date and allocation of each release. Principal reductions consume the selected amount once. Prevent allocations that exceed available proceeds or outstanding principal. Flag invalidated allocations after upstream edits. Never count a release both as retained cash and as spent principal.
- Keep baseline and simulated schedules distinct. Feed dated effects into the scenario cash ledger once. Reconcile the resulting cash balance and reduced debt service before export. Do not feed simulated outputs back into the baseline.
- Example acceptance case — unlocking 30 and selecting an exit worth 20 makes 50 available. Allocating 40 leaves 10 unspent. Undoing the exit invalidates the 40 allocation. Reset restores the original debt and cash schedules.

## First-load demo

Seed an isolated, clearly labeled synthetic company named **Sample EV & Solar Co. (Demo)** with EV procurement debt, a liquidity squeeze, varied project performance, pledged collateral and bank covenants. Use fixed dates and repeatable IDs. Provide enough reviewed demo inputs for every calculation and trace them to labeled seed records. Never imply these are reported company figures. Reruns must preserve user data and avoid duplicate rows. The demo must open without requiring document uploads or AI calls.

See the [module workflow](../skills/module-builder/SKILL.md) for implementation checks and the [AI boundary](../skills/ai-grounding/SKILL.md) for evidence handling.
