# Parity Turnaround OS · Architecture

Parity connects six modules through a verified company profile. [Progress](../progress.md) records the implementation and verification results. A saved debt scenario can be selected for the preview and both downloads. In private workspaces, unsaved sensitivity controls stay in their module.

## Public demo sandbox

The default demo can run without a data file. A company marked `isDemo` gets one of three immutable [case studies](../src/sandbox/presets.ts). The server and first client render use the clean Sample EV FY25 baseline. The [yearly snapshots](../src/sandbox/years.ts) add synthetic FY24 and FY26 closes for each company. These are illustrative annual cases. Their facilities, monthly instalments, project identities and working-capital assumptions recur. Financial statements, opening cash, loan balances, core project results and the dated 13-week schedule belong to the selected close.

After hydration the browser restores `parity:sandbox:v1:active` and the selected year per company from `parity:sandbox:v1:year:<presetId>`. FY25 retains the original `parity:sandbox:v1:<presetId>` key. FY24 and FY26 append the year to that key. Tabs can compare different years, with controls, project choices, saved terms and mission dismissal synchronized for matching company and year. Reset clears just that combination. If storage is blocked the controls remain usable in memory.

[computeSandbox](../src/sandbox/compute.ts) passes the merged projects and verified statements through the same pure preparation and engine functions used by the private workspace. The 13-week plan retains its contractual debt schedule. Only explicit project exits fund optional debt paydown. Mission and report verdicts use 12% baseline WACC. The Capital sensitivity slider is a temporary comparison. Saved debt terms are replayed with current project decisions.

For these synthetic cases, the projection assumes that an extension of at least 12 months moves the disclosed scheduled principal out of current liabilities. This changes the current ratio without creating cash or reducing total debt. The Debt Lab and dossier identify that assumption. The private debt model keeps the original liability split. A solved mission levels the two instruments. The grade and status colors continue to report the calculated bands, including residual leverage risk.

Demo Co-Pilot maps prompts to cited local engine results without a provider call. Demo imports use an explicit preview request, parse in memory and return unconfirmed cells for viewing only. Profile edits, confirmations, normal uploads and retries, project writes and scenario writes reject the demo at the server boundary. Anonymous visitors are prompted to sign in before any upload or preview. The browser sends the active projection to the export POST routes. Each handler validates the controls, company identifier and year, then recomputes the report from its own matching snapshot. Requests from older clients without a year default to FY25. GET continues to use the repository. Private files and real profiles require a separately secured workspace.

Run `npm run test:sandbox` with a production server on localhost port 3000 and Chrome installed. This checks two browser contexts, all three cases, mobile controls, the Co-Pilot stream, six files and the unchanged database hash.

## Account boundary and storage

The public demo is rendered from immutable presets. No session cookie means no database query. Account pages use Better Auth with email and password, plus Google when both credentials are configured. [Session resolution](../src/lib/session.ts) uses the server's request headers. The company cookie selects among companies owned by that session. An expired session or another user's identifier cannot grant access. A new company starts empty. Statements, loans and projects can be confirmed in stages. The first schedule takes opening cash and the close date from a confirmed balance sheet. A matched set of statements, reconciled loans and 13 reviewed weeks is required before analyses become available.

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

The browser sends the decision displayed in Capital along with its replacement. The repository checks the expected decision inside the write lock. Debt Lab independently checks available proceeds and recalculates the preview at save time.

## System boundaries

| Location or service | Responsibility |
| --- | --- |
| Next.js 16.5 App Router, TypeScript, Turbopack | Server-render the shell and authorized baseline. Client components manage interactions and render engine results. |
| Tailwind CSS v4, Radix UI, Recharts and SVG | Implement the [Pilot Panel](design-system.md) with accessible controls, charts and gauges. |
| Better Auth on Neon PostgreSQL | Self-host sessions. Check company access at every read, write, upload, chat and export boundary. |
| `src/db/schema.ts` and Drizzle ORM | Define the [nine domain tables](schema.md), constraints and migrations. Assemble verified inputs and provenance within the authorized company. |
| Cloudflare R2 or Neon Object Storage | Keep originals private. Persist an object reference. Issue time-limited access only after authorization. |
| Server-side document parsers | Read Excel and CSV deterministically with `exceljs`. Extract PDF text locally with `unpdf`. Preserve text, units and page, row or cell locations independently of the model. |
| `src/ai/` | One provider-agnostic Vercel AI SDK adapter for mapping parsed text to strict Zod drafts and answering Co-Pilot questions from cited, verified evidence. |
| `src/engine/` | Pure `decimal.js` calculations, rules and scenario composition. No database, network, model, browser, environment, clock or random reads. Test with Vitest. |
| Server Actions and route handlers | Validate inputs and access, call the engine, persist reviewed changes transactionally and deliver streams or files. Derive actor and scope from the authenticated request. |
| `@react-pdf/renderer` and `exceljs` | Render a board PDF and multi-tab workbook from one snapshot. Use the same engine values and assumptions the user reviewed. |

## Provider configuration

Use `ai` and `@ai-sdk/openai-compatible` on the server. Connect the drawer to the application's validated stream with `@ai-sdk/react`. Keep provider URLs, models and credentials on the server. Use the same configuration for both tasks. These are the proposed defaults for each configured provider.

| `AI_PROVIDER` | `AI_BASE_URL` | `AI_MODEL` | `AI_API_KEY` |
| --- | --- | --- | --- |
| `ollama` | `http://localhost:11434/v1` | [`gemma4:26b-a4b`](https://ollama.com/library/gemma4:26b-a4b) | Optional locally |
| `groq` | `https://api.groq.com/openai/v1` | [`openai/gpt-oss-120b`](https://console.groq.com/docs/model/openai/gpt-oss-120b) | Required |
| `openrouter` | `https://openrouter.ai/api/v1` | [`qwen/qwen3.8-27b`](https://openrouter.ai/qwen/qwen3.8-27b) | Required |

The cloud IDs qualify the brief's `gpt-oss-120b` and `qwen3.8-27b` with their provider namespaces. Allow an explicit compatible model override. The Ollama host is relative to the application server. A hosted deployment needs a reachable endpoint for local inference.

Keep the provider choice explicit. Set the four variables in a private `.env.local` using [the example](../.env.example) or omit the URL and model to use the selected provider's defaults. Ollama requires a model installed on the server and a loopback endpoint ending in `/v1`. Cloud providers require the corresponding URL above and a server API key. A stale provider URL fails closed. Cloud mapping sends selected document text to the configured service. Cloud chat sends only the question and the necessary verified evidence. There is no automatic provider switch on timeout or failure. Verified dashboards, simulations and exports work when AI is unavailable.

The Co-Pilot uses `streamText` to select relevant claim IDs from an engine-backed snapshot. The server validates the complete selection before streaming rendered claims and citations to `useChat`. Model tokens, previous chat messages and unconfirmed documents are excluded from the evidence chain. The PDF mapper uses `generateObject` with strict Zod validation and source matching.

## Uploads and downloads

- `POST /api/upload` accepts one file at a time, up to 10 MB. XLSX and UTF-8 CSV use the same columns as the downloadable XLSX templates. Use one ledger sheet, at most 500 rows, INR crores, percentage points and ISO dates. XLSX expansion is limited to 24 MB. Formula cells need review.
- Use searchable consolidated INR crore statements. PDFs can contain up to 500 pages. Mapping uses the selected text with page and line IDs and a 100,000 character prompt limit. A mapping failure can be retried from the saved evidence. Scans need a searchable replacement.
- The review queue lists the file, row, field, source, confidence and proposed value. Saving corrections only changes the draft. Confirming publishes every reviewed record in the selected document atomically. The monthly loan ledger, survival schedule and annual statements retain distinct time bases.
- `GET /api/export/pdf` and `GET /api/export/excel` default to the latest saved scenario, falling back to the verified baseline. The preview sends its `scenarioId` and `revision` on download. A mismatched revision returns HTTP 409 so the user can refresh the report.
- The PDF route uses the bundled Noto Sans Devanagari TrueType font for Devanagari names. Use Node 22.14 or newer for package discovery. The font is loaded locally on demand.

## From documents to decisions

1. **Intake.** In 00, collect company details and any combination of high debt, loan repayment stress, cash crunch, heavy capex and asset sales. Accept drag-and-drop annual reports, balance sheets, income statements and cash flow statements. Offer Loan Ledger and Project Ledger templates in Excel and accept corresponding CSV files.
2. **Parse and map.** Check file type, size and company access on the server. Store the original privately. Parse XLSX cells and CSV rows with `exceljs` or extract per-page text with `unpdf`. If a PDF has no usable text, request a searchable copy. Send only relevant text with source identifiers to the configured mapper. Check the returned JSON against Zod, match every proposed value to its source and stage it with `is_verified: false`. A failed import leaves the approved baseline intact.
3. **Review & Confirm.** Show proposed values alongside their exact sources, periods, units, missing fields and conflicts. Validate corrections and atomically publish the selected records with audit entries. Follow the [promotion rules](schema.md) even for tables without a verification flag. Keep retries safe and reject stale review submissions.
4. **Assemble.** Select a consistent reporting period and scope across verified statements, schedules, projects and loans. Resolve duplicate fields once, flag disagreements and retain provenance. Pass decimal strings and explicit dates to the engine. A missing dependency disables only the results that require it.
5. **Simulate.** Pair an immutable baseline with the selected assumptions. Run the same pure functions for interactive previews and server recomputation. Discard late responses for old assumptions. Persist only server-computed impact, with the baseline revision and calculation version. Require recomputation if either changes.
6. **Explain and export.** Give Co-Pilot only authorized evidence and traceable engine outputs. Validate claims before streaming them. Generate both export formats for the same revision. Identify the company, period, currency, scenario assumptions, source references, unavailable metrics and demo status.

## Module contracts

| Route | Reads | Produces |
| --- | --- | --- |
| 00 · Data Hub | Intake, documents, templates and reviewer edits | Verified baseline and audit trail |
| 01 · Diagnostic Radar & Co-Pilot | Verified profile and approved rules | Six health indicators, ratios and red flags. Each Problem → Financial Evidence → Business Impact → Recommended Action links to 02, 03 or 04 |
| 02 · Survival & Cash Unlock | Starting cash, 13 scheduled weeks, working capital balances and stress inputs | First nonpositive closing week, weekly ledger, cash released by receivables, inventory and payables |
| 03 · Capital Allocation Optimiser | Verified portfolio, budget, dated investment inputs and return assumptions | Investment totals, performance counts, project metrics, Continue / Review / Exit recommendations and selected exit proceeds |
| 04 · Debt & Covenant Lab | Loan terms, collateral, covenant definitions, allocations from 02 and 03, rate and tenure changes | Maturities and lender exposure, debt service, monthly cash flow, DSCR and covenant status before and after |
| 05 · Turnaround Dossier | One reviewed snapshot of 01–04 | PDF and workbook covering diagnosis, 13-week plan, project decisions, debt restructuring and covenant impact |

## Scenario integrity

- A recommendation in 03 has no cash effect. A selected Exit makes its liquidation proceeds available to 04 once. Reversing the decision removes the source. A working capital release in 02 follows the same rule.
- Track the source, amount, availability date and allocation of each release. Principal reductions consume the selected amount once. Prevent allocations that exceed available proceeds or outstanding principal. Flag invalidated allocations after upstream edits. Never count a release both as retained cash and as spent principal.
- Keep baseline and simulated schedules distinct. Feed dated effects into the scenario cash ledger once. Reconcile the resulting cash balance and reduced debt service before export. Do not feed simulated outputs back into the baseline.
- Example acceptance case — unlocking 30 and selecting an exit worth 20 makes 50 available. Allocating 40 leaves 10 unspent. Undoing the exit invalidates the 40 allocation. Reset restores the original debt and cash schedules.

## First-load demo

Seed an isolated, clearly labeled synthetic company named **Sample EV & Solar Co. (Demo)** with EV procurement debt, a liquidity squeeze, varied project performance, pledged collateral and bank covenants. Use fixed dates and repeatable IDs. Provide enough reviewed demo inputs for every calculation and trace them to labeled seed records. Never imply these are reported company figures. Reruns must preserve user data and avoid duplicate rows. The demo must open without requiring document uploads or AI calls.

See the [module workflow](../skills/module-builder/SKILL.md) for implementation checks and the [AI boundary](../skills/ai-grounding/SKILL.md) for evidence handling.
