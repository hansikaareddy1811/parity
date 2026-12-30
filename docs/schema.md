# Parity data model

Parity uses nine financial tables, four Better Auth tables and one private original-file table in Neon. The local store keeps nine corresponding financial arrays in `.data/db.json` and uses a separate SQLite auth store. See the [storage notes](architecture.md) before reseeding.

## Shared conventions

- Financial records use UUID primary keys. Better Auth uses text identifiers. Every `company_id` is a required foreign key to `companies.id`. Each `covenants.loan_id` references `loans.id` and inherits its company through that loan.
- Use `numeric(18,2)` for money and `numeric(10,4)` for rates and thresholds. Carry exact decimal strings across Drizzle and JSON boundaries into `decimal.js`. A `_pct` value of `8.5` means 8.5%. Covenant thresholds use the metric's units, e.g. `1.25` for 1.25×. The synthetic demo uses **INR crores** for every amount, including weekly flows and monthly repayments. Its statements declare the unit in `lineItemsJson.unit`. Preserve printed units in staging and normalize all inputs to the profile's declared scale before combining them.
- Preserve missing observations as null and explicit zeros as zero. Validate JSONB payloads against versioned Zod contracts. Reject incompatible currency, period, or reporting scope before combining figures.
- Index company foreign keys and `covenants.loan_id`. Scope each read and mutation to the authenticated user's authorized company, including nested IDs, file access and scenario references. Ownership is enforced in the server repository.

## Table dictionary

All nine financial tables have a generated UUID primary key. Each foreign key cascades on deletion. All `created_at` timestamps include the time zone and default to the current time.

### Authentication and originals

- `user`, `session`, `account` and `verification` follow [Better Auth's Drizzle schema](../src/db/auth-schema.ts). Session and account rows cascade when a user is deleted.
- `document_originals.document_id` references `uploaded_documents.id` with cascade deletion. `content_base64` stores the original separately from the review and analysis data.

### `companies`

- **Text** `user_id` references `user.id` with cascade deletion. Only an exact server-session owner can access a private workspace. Seed records have no owner.
- **Integer** `revision` guards concurrent writes, starting at zero.

- **UUID** `id`
- **Text** `slug` (unique), `name`, `industry`, `currency` (default INR), `fiscal_year_end` (recurring month and day)
- **Timestamp with time zone** `created_at`
- **JSONB** `pain_points` holds a selection of high debt, repayment stress, cash crunch, heavy capex and asset sales.
- **Boolean** `is_demo` defaults to false. Isolate synthetic demo records under a dedicated company.

### `uploaded_documents`

- **UUID** `id`, `company_id`
- **Text** `doc_type`, `file_name`, `file_url`
- **Enum** `extraction_status` allows pending, needs_review, verified and failed.
- **Timestamp with time zone** `created_at`
- **JSONB** `raw_extracted_json` separates local parser evidence from the Zod-validated draft. Preserve the original strings and source locations from `exceljs` or `unpdf` alongside the mapped records with `is_verified: false`.

The local adapter stores private originals under `.data/uploads/<company-id>/<digest>`. File locators are internal. Each document stores its format, content digest, revision, source evidence, original response and editable draft rows separately. The row kind distinguishes the two ledgers and three statement types. A successful draft enters `needs_review`. A failed PDF mapping retains local text for retry. Confirmation checks the document revision and the verified company snapshot before publishing any rows. A document status never grants access to its figures.

### `financial_statements`

- **UUID** `id`, `company_id`
- **Text** `period_label`
- **Enum** `statement_type` allows balance_sheet, income_statement or cash_flow.
- **Numeric** `revenue`, `ebitda`, `net_income`, `interest_expense`, `cash_and_equivalents`, `current_assets`, `current_liabilities`, `inventory`, `accounts_receivable`, `accounts_payable`, `total_assets`, `total_debt`, `total_equity`, `operating_cash_flow`, `capex`
- **JSONB** `line_items_json` holds period boundaries, reporting scope, units and additional verified inputs such as cost of sales, EBIT and scheduled principal payments where disclosed.
- **Timestamp with time zone** `created_at`
- **Boolean** `is_verified` defaults to false.

Keep one active verified row per company, period, scope and statement type. Combine complementary statements for the same reporting period. Resolve conflicting sources during review. Retrieve comparative opening balances from the preceding verified period.

Statement identity includes the verified start and end dates. Within a scope, label case and spacing differences such as `FY 25` and `FY25` refer to the same period when both dates match. Confirmation preserves the existing label and record ID, keeps the source text in the draft history and rejects conflicting dates or labels. The first reviewed cash week must start after the active period closes. A later close that would reuse past weeks remains in review until a compatible schedule is available.

### `survival_profiles`

- **UUID** `id`, `company_id`
- **Numeric** `starting_cash`
- **Integer** `receivables_days`, `payables_days`, `inventory_days`
- **JSONB** `weekly_schedule_json` contains 13 consecutive, ordered weeks, each with a week start date, inflows, operating outflows and separate debt service. Identify receipts eligible for revenue stress and payment delay independently.

Use one current baseline per company. Source opening cash from the corresponding verified balance or a reviewed reconciliation. Keep scenario changes separate.

### `projects`

- **UUID** `id`, `company_id`
- **Text** `name`
- **Enum** `status` allows ongoing, completed or discontinued.
- **Enum** `decision` allows continue, review (default) or exit.
- **Boolean** `is_verified` defaults to false for new projects. Local projects created before Phase 4 were confirmed records and load as verified.
- **Integer** `risk_score`, `strategic_importance` each range from 1 to 10.
- **Numeric** `initial_investment`, `additional_capital`, `annual_revenue`, `operating_costs`, `remaining_capex`, `expected_return_pct`, `actual_return_pct`, `liquidation_value`

Separate lifecycle status, performance against target and the selected decision. A recommendation alone releases no funds. Initialize a new scenario from confirmed decisions and keep subsequent simulations in that scenario. Count each selected project's liquidation value at most once per scenario.

### `loans`

- **UUID** `id`, `company_id`
- **Text** `lender_name`, `collateral_desc`
- **Numeric** `principal_outstanding`, `interest_rate_pct`, `monthly_repayment`
- **Date** `maturity_date`
- **Boolean** `is_secured`, `is_verified` (verification defaults to false)

Identify facilities by ID because a lender can issue several loans. Reconcile outstanding balances to the corresponding statement total before presenting a combined profile.

### `covenants`

- **UUID** `id`, `loan_id`
- **Enum** `metric` allows DSCR, DEBT_TO_EQUITY, CURRENT_RATIO and INTEREST_COVERAGE.
- **Enum** `operator` allows GTE or LTE.
- **Numeric** `threshold_value`

Allow only supported metric and comparison pairs. Evaluate each test under its facility's documented definition. Read covenants only through the authorized company's verified parent loan.

### `scenarios`

- **UUID** `id`, `company_id`
- **Text** `name`
- **JSONB** `assumptions_json` records the baseline revision, effective date, stress inputs, selected project IDs, working capital changes, settlement dates and loan allocations by source.
- **JSONB** `computed_impact_json` stores reproducible engine outputs with the engine version and input references.
- **Timestamp with time zone** `created_at`

Refresh stale results when the baseline, assumptions or engine change. Keep projections distinct from verified facts. Derive available paydown cash from the selected inputs in the engine.

### `audit_logs`

- **UUID** `id`, `company_id`, `record_id`
- **Text** `table_name`, `field_name`
- **Enum** `actor` allows ai_extraction or user_edit.
- **JSONB** `old_value`, `new_value`
- **Timestamp with time zone** `created_at`

Append changes in the same transaction as the reviewed write. Resolve `actor` on the server. Validate the target table, field and company because `record_id` can address multiple tables. Index by company, table, record and time. Preserve the field's value and source locator with each revision so a citation survives a later correction.

## Verification boundary

1. Stage extractions and ledger imports in `uploaded_documents`. Complete statement, loan and project rows also enter their typed tables with `is_verified = false`. Incomplete rows remain in document staging until required fields are supplied. Every analytical read filters for verified rows.
2. Present source values and edits in Review & Confirm. Check company ownership and the reviewed revision again on submission. Atomically promote approved records, save provenance and append audit entries. Keep the previous approved baseline available until the transaction succeeds.
3. Match a loan by lender and maturity date, a project by name, and a statement by type, period and scope. Keep existing loan IDs and project decisions on matched updates. A confirmed loan ledger sets the reviewed balance sheet debt to the engine total shown before confirmation. A confirmed closing cash balance sets Survival opening cash. Retain the previous values in the audit trail.
4. Build a company-scoped verified profile for the engine, Co-Pilot and exports. Link each cited field to its canonical row, period, source document ID, statement or ledger label, original scale and exact locator (PDF page and line, worksheet and cell, or CSV row and column). Label synthetic seed sources explicitly.

## Decisions before implementation

The listed project fields alone cannot establish a cash flow series, investment horizon, available budget or all WACC inputs. Decide how to persist reviewed project schedules, capital assumptions, facility repayment terms, covenant definitions and baseline revisions. Record hypothetical inputs in scenario assumptions and return unavailable for missing facts. Use the [financial engine skill](../skills/financial-math-engine/SKILL.md) for required inputs and the [AI grounding skill](../skills/ai-grounding/SKILL.md) for extraction and citations.
