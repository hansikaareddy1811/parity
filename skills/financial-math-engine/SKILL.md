---
name: financial-math-engine
description: Implement or review deterministic Parity financial calculations, scorecards, flags, cash forecasts, investment decisions, loan scenarios and covenant comparisons. Use for formula changes, numerical edge cases and Vitest coverage.
---

# Build a financial calculation

Start from [verified inputs](../../docs/schema.md) and explicit scenario assumptions. These are the Parity calculation conventions. Document any different lender definition with its verified source and test it separately. Never infer missing terms, risk bands or industry benchmarks.

## Numeric contract

- Put all financial arithmetic, comparisons, deltas, rounding and classifications in pure TypeScript in `src/engine/`. Keep every file, including tests, free of database, React and AI imports. Pass in dates, schedules and assumptions. Use the shared `decimal.js` clone from [utils.ts](../../src/engine/utils.ts) with 40 significant digits and half-up rounding. Prefer decimal strings on input. Convert to numbers only in final DTOs, using two decimal places for amounts and four for ratios and percentage points. Use native integers for indexing and counts.
- Normalize approved amounts to a common currency unit. Divide percentage points by 100 once for formulas. A cut of 100 basis points is a rate change of 0.01. Keep intermediate precision, compare before display rounding and reconcile the last scheduled payment to clear any rounding residue.
- Match period, reporting scope and currency. Use positive magnitudes for expense, capex and payment inputs in subtraction formulas. Net income, net flows and investment cash flows are signed. Keep zero distinct from missing. Use `safeDiv` with a null default for a zero denominator. Reject invalid assumptions and keep undefined metrics null. Never return NaN or infinity.
- Pass the calculation basis, unit, references and assumptions alongside the result when wiring the engine to UI, Co-Pilot and exports.

## 01 · Diagnostic Radar

Pass one verified annual period and its loan ledger to `calculateRatios`. Use closing balances. Multiply percentage ratios by 100. These definitions follow the Phase 2 product brief. The historical EBIT and CFADS examples in the seed describe different measures.

| Indicator | Calculations |
| --- | --- |
| Liquidity | Current ratio = current assets / current liabilities. Quick ratio = (current assets − inventory) / current liabilities. Working capital = current assets − current liabilities. |
| Solvency | Debt-to-equity = total debt / total equity. Debt-to-assets = total debt / total assets. Nonpositive equity makes D/E and ROE unavailable. |
| Profitability | Gross margin = (revenue − cost of goods sold) / revenue. Operating margin = EBITDA / revenue. Net margin = net income / revenue. |
| Efficiency | Asset turnover = revenue / total assets. ROA = net income / total assets. ROE = net income / total equity. |
| Cash Flow | OCF = verified operating cash flow. Free cash flow = OCF − capex. Monthly cash burn = max(0, −free cash flow) / 12. If OCF is missing, leave all three unavailable. |
| Debt Servicing | Interest coverage = EBITDA / interest expense. DSCR = OCF / (12 × sum of monthly payments). Only when OCF is absent, use EBITDA − capex as the numerator and identify the fallback in `dscrBasis`. |

### Phase 2 grading policy

| Indicator | Healthy | Watch | Distressed |
| --- | --- | --- | --- |
| Liquidity | Current ratio ≥ 1.5 | 1 to below 1.5 | Below 1 |
| Solvency | D/E ≤ 1.5 | Above 1.5 through 2.5 | Above 2.5 or equity ≤ 0 |
| Profitability | Net margin ≥ 5% | 0% to below 5% | Below 0% |
| Efficiency | Turnover ≥ 1 | 0.5 to below 1 | Below 0.5 |
| Cash Flow | OCF positive and FCF ≥ 0 | OCF zero or positive with negative FCF | OCF negative |
| Debt Servicing | DSCR ≥ 1.5 and coverage ≥ 3 | Neither distressed and at least one below healthy | DSCR < 1.25 or coverage < 1.5 |

An unavailable test scores Watch unless another test in that category is distressed. Zero debt with no service or interest scores Healthy for debt servicing. Sum 0 points per Healthy, 1 per Watch and 2 per Distressed. Assign A at 0, B at 1–2, C at 3–5, D at 6–8 and F at 9–12. These are product rules, independent of contractual covenant tests.

`detectRedFlags` uses the unrounded classifications, a verified prior margin if supplied and project Exit verdicts. Emit Problem → Financial Evidence → Business Impact → Recommended Action, with a destination in 02, 03 or 04. Keep critical issues before warnings.

## 02 · Survival and working capital

1. Give `simulateSurvival` consecutive weeks, normally 13 and otherwise 4, 26 or 52. Start at the verified opening cash balance. Keep a separate baseline and adjusted forecast. Assume customer receipts unless explicitly exempt. Apply `receipt × (1 − revenueDropPct / 100)` before adding the delay. Use a 0–100% drop and nonnegative whole days. For a delay of 7k + r days, allocate (7 − r)/7 of a receipt to week t + k and r/7 to the following week. Track amounts beyond the horizon as deferred inflows.
2. Compute `close[t] = close[t−1] + inflows[t] − operatingOutflows[t] − debtService[t]`. Day Zero is the first week in the horizon with an unrounded closing balance strictly below zero. An exact zero stays solvent. Return null if no week qualifies.
3. Add the one-time release to adjusted week 1. Reject days that reduce receivables or inventory below zero. Use annual baseline amounts in the same units as weekly flows.

| Source | Cash available |
| --- | --- |
| Receivables | revenue × arTightenDays / 365 |
| Inventory | cost of goods sold × inventoryCutDays / 365 |
| Payables | cost of goods sold × apStretchDays / 365 |

Inventory releases at cost and payables use cost of goods sold as a proxy for purchases. When integrating modules, deduct any cash sent to 04 from retained liquidity once.

### Forecast, actual weeks and the cash pool

- `operatingRunRate`: weekly receipts = revenue × 7 / 365. Weekly outflows = (revenue − EBITDA) × 7 / 365, which covers cost of goods sold and operating expenses. Return null when any input is missing or EBITDA exceeds revenue.
- `workingCapitalDays`: receivables × 365 / revenue, and inventory or payables × 365 / cost of goods sold, to the nearest day.
- `debtServiceSchedule` places each instalment in the week that contains its due date. Restructured terms replace those instalments, and prepayments and fees leave in the plan week.
- `buildForecast` never changes the 13 confirmed weeks. Later weeks use the run rate and the loan ledger. `rollForward` stores the actual week with the forecast it replaced, so reopening it restores every projection.
- `allocateCash`: closing = opening + exit proceeds − exit costs + working capital − prepayments − fees − committed capex − approved proposals − proposals waiting for cash. Shortfall = max(0, reserve − closing) once a plan claims cash. Return `unverified` without a verified balance sheet.
- Exit proceeds that repay loans must not appear again as company cash. Test every combined plan by adding the entries and comparing the total with the closing balance.

## 03 · Capital allocation

- `evaluatePortfolio` defaults to 12% WACC. Invested capital = initial investment + additional capital. Outlay = invested capital + remaining capex. Annual net cash flow = annual revenue − operating costs. Count a project as performing when actual return meets or exceeds its target.
- Five-year simple ROI = (5 × annual net cash flow − outlay) / outlay. ROIC = supplied NOPAT / average invested capital. When those inputs are absent, use annual net cash flow / invested capital as a pre-tax proxy and label it with `roicBasis`. Report both as percentages.
- NPV = −outlay + Σ annual net cash flow / (1 + WACC / 100)^t, t = 1…5. Require WACC above −100%. Five equal end-of-year receipts are assumed. Count remaining capex only once.
- Solve IRR on the positive discount factor q = 1 / (1 + r). Apply Newton–Raphson to q + q² + … + q⁵ = outlay / annual net cash flow. Stop at relative residual 1e−32 or 100 iterations. Return null without a sign change or on nonconvergence. Return 100 × r on success.
- Continue if IRR exceeds WACC and NPV is positive. Exit if NPV is negative and strategic importance is at most 5. Review all others. A recommendation releases no cash. Sum liquidation values only for explicit Exit decisions, rejecting duplicate IDs.

- Keep the five-year model above as the default for ledger projects. The next three rules never change its verdict.
- `evaluateProposal` values a proposed project over its own life of 1–30 years, after 0–10 years of construction. Year 0 = −capex. Working capital leaves when operations start and returns in the final year. Operating flows arrive at each year end. Depreciation is a straight-line share of capex, up to its cost. Taxable income = operating cash − depreciation − losses carried forward, and a loss earns no refund. In the final year add terminal value less undepreciated cost to taxable income. A null discount rate uses the company WACC. ROI = total net cash / (capex + working capital). ROIC = average after-tax operating profit / the same capital. IRR is null unless the flows change sign once. Payback interpolates within the year in which the balance turns positive for good.
- `planAllocation` spends the lower of the budget and closing cash − reserve − remaining capex of continuing projects. Remove a proposal above the risk limit, with NPV at or below zero, or needing more than the limit alone. If DSCR is below 1.25× or a covenant is breached, its NPV at the costliest loan's rate must also be positive. Test every combination of the rest, up to 12. Highest NPV wins, then least capital, then lowest risk. Exit proceeds are never counted. Without a budget or verified cash, nothing is approved.
- `recommendProjects` compares hold value, five years of net cash flow less remaining capex, with liquidation value less exit costs, discounted over the months to sale. Sunk capital is left out. The rate is WACC, or the costliest loan's rate if higher while debt has priority. Exit when selling is worth more, or Defer when importance is above 5. Otherwise Defer if remaining capex exceeds the risk limit or the cash above the reserve. Strategic projects claim that cash first.

## 04 · Debt and covenants

- `simulateDebt` takes remaining months as of the reporting snapshot. Sum verified balances and monthly obligations. Annual debt service = 12 × recurring monthly payments. Weighted annual rate = Σ(principal × rate) / total principal. Use the same DSCR and coverage definitions as Radar.
- Apply available cash to the highest original rate first, retaining input order for ties. Cap each reduction at the outstanding balance. Return excess cash separately. Reject negative adjustments, duplicate loans, unknown covenant references and invalid terms.
- Preserve contractual payments on untouched loans. For changed loans use P = remaining principal, i = max(0, annual rate in percentage points − rateReductionBps / 100) / 1200, n = remaining months + extension months. Monthly payment in arrears = P × i / (1 − (1+i)^(-n)). Use P / n for zero rates and zero for full payoff.
- Scale reported interest expense by the ratio of revised to initial principal-weighted nominal interest amounts. Preserve expense when exposure is unchanged and set it to zero on full payoff. Keep current assets and current liabilities fixed for private profiles because their loan ledger lacks a maturity split. The three public case studies explicitly assume that an extension of at least 12 months terms out the disclosed scheduled principal. Use `simulateRefinancing` only for this labelled scenario and keep `simulateDebt` on the verified balance for private profiles.
- An optional `loanId` limits the rate cut and extension to one facility. Paydown order is unchanged. Reject an unknown ID. Scheduled principal moves only when every facility is extended.
- `facilities` gives a loan its own terms, which replace the common ones. A refinance rate replaces the rate cut. The fee applies to the whole balance when terms change, or to the prepayment when nothing else does. Prepayments and fees use exit proceeds first. The rest leaves company cash and reduces current and total assets.
- Relief sits inside the remaining term. A moratorium capitalises interest, then interest-only months hold the balance, then level payments run to the balloon. At least one level payment remains. DSCR uses payments due in the next 12 months, including a balloon in that window. Report `afterRelief` beside it, because a moratorium can hide a later breach.
- `lifetimeCost` sums interest from the reporting close to maturity. An unchanged loan follows its current instalment, and any balance left is shown as due at maturity. `compareRestructuring` isolates each lever. A lever that is not set returns null.
- Compare unrounded values to each facility's GTE or LTE threshold. Equality passes. Under the requested binary status contract, an unavailable metric is marked breach with reason `unavailable` for review. Full payoff exempts minimum DSCR and interest coverage tests with reason `debt_paid_off`. A cure requires a measured breach followed by a pass.

## Historical trends and priorities

- `analyzeTrends` accepts closes of 350–380 days and keeps the latest five. A year-over-year change needs adjacent closes, at most 7 days apart. Percentage change is null when the earlier figure is zero or negative. Direction follows the two decimals on screen.
- Five patterns are tested on the latest interval: revenue up while net margin or net profit falls, debt growing faster than revenue, interest growing faster than EBITDA, operating or free cash flow falling, and DSCR falling below 1.50×. A net loss, negative operating cash flow or DSCR below 1.00× makes the matching pattern critical.
- `rankLoanPressure` orders open facilities by monthly repayment, then rate. `weakProjects` lists negative NPV or IRR below WACC, lowest NPV first. `exitCandidate` prefers an Exit verdict.

## Vitest gate

Run `npx vitest run`, `npx tsc --noEmit` and `npm run test:coverage`. Require 100% statements, branches, functions and lines across every engine source file. Keep pure test fixtures under `__tests__` and reuse the shared synthetic data. Exercise precision boundaries, missing values, delayed receipts, negative or zero cash, project verdict ties, duplicate exits, high-rate-first payments, payoff and covenant equality. Replaying a scenario must leave inputs unchanged.

| Reference case | Expected result |
| --- | --- |
| Opening 20, net outflow 10 per week | Week 2 closes at zero. Day Zero is week 3. |
| Annual revenue 3,650, AR reduced by 10 days | Release 100 |
| Outlay 120, five year-end receipts of 24, WACC 0% | NPV 0, IRR 0%, Review |
| OCF 150 and monthly debt service 10 | DSCR 1.25× meets an inclusive 1.25× floor |
| Principal 1,200 less 240 applied, 12 months at 0% | Monthly payment 80 |
| Opening 18.50, prepayment 12.00, proposal 9.00, reserve 4.00 | Pool closes at −2.50 with a shortfall of 6.50 |
