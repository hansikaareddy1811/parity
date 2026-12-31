import { buildActionPlan, type ActionWindow, type PlannedAction } from "@/engine/action-plan";
import type { DebtScenarioInput, simulateDebt } from "@/engine/debt";
import type { Forecast, ForecastSource } from "@/engine/forecast";
import { unassessedCovenants, type simulateAvailableDebt } from "@/engine/partial";
import { planReach, recommendStrategy, type compareRestructuring, type LifetimeCost, type ScenarioOutcome } from "@/engine/restructuring";
import { rankRisks } from "@/engine/risks";
import { analyzeTrends, trendMetrics } from "@/engine/trends";
import { proposalReasons, projectReason } from "@/lib/capital-copy";
import { num } from "@/lib/format";
import {
  actionAmount, changeNames, changeTone, conflictText, describeAction, describeRisk, entryNames, moduleNames, outcomeRows, ownerNames,
  sourceNames, strategyNames, strategyReason,
} from "@/lib/plan-copy";
import { describeTerms, noTerms, type LenderTerms } from "@/lib/planning";
import type { PreparedProfile } from "@/lib/prepare-workspace";
import { covenantsNotAssessed, itemKeys, profileItems } from "@/lib/readiness";
import { patternEvidence, patternTitle, tableMetrics, trendDelta, trendLabels, trendNotes, trendPct } from "@/lib/trend-copy";
import type { TurnaroundView } from "@/lib/turnaround";
import type { Workspace } from "@/lib/workspace";
import { figure, text, type Cell, type Section, type Table } from "./cells";

type Data = Omit<PreparedProfile, "survival" | "schedule"> & Pick<Workspace, "documents" | "financialStatements" | "sources" | "survival">;
type Impact = ReturnType<typeof simulateDebt> | ReturnType<typeof simulateAvailableDebt>;
const cr = (value: number | string | null) => num(value as `${number}` | null) + " Cr";

/** The baseline and the plan in two sentences, before any table. */
export function headline({ baseline, combined, horizon, hasPlan }: TurnaroundView) {
  const cash = (week: number | null | undefined) => week === undefined ? "" : week === null ? "cash stays positive for " + horizon + " weeks" : "cash runs short in Week " + week;
  const now = [baseline.grade && "the company is graded " + baseline.grade, cash(baseline.shortfallWeek)].filter(Boolean).join(" and ");
  const next = [cash(combined.shortfallWeek), combined.monthlyDebtService !== null && "monthly debt service is " + cr(combined.monthlyDebtService)].filter(Boolean).join(" and ");
  return (now && "At the verified baseline, " + now + ". ") + (hasPlan && next ? "Under the combined plan, " + next + ". " : "");
}

export function executiveTables(data: Data, view: TurnaroundView): Table[] {
  const { readiness, debtPosition: gap, issues } = data;
  const pending = unassessedCovenants(data.covenants, data.statement).length;
  const states = { verified: ["VERIFIED", "good"], not_required: ["NOT REQUIRED", "good"], renewal: ["NEEDS RENEWAL", "watch"], missing: ["REQUIRED", "watch"] } as const;
  const details = {
    verified: "Included in this report", not_required: "The company reports no debt",
    renewal: "It starts before the current close", missing: "Sections that need it are marked",
  };
  const differs = gap.status === "required" || gap.status === "explained";
  return [
    {
      title: "Baseline and combined turnaround", columns: [["Measure", 34], ["Baseline", 23], ["Combined plan", 23], ["Change", 20]],
      rows: view.hasPlan ? outcomeRows(view.baseline, view.combined, view.changes, view.horizon).map(row => [
        text(row.label), text(row.before), text(row.after), row.change ? text(changeNames[row.change], changeTone[row.change]) : text("—"),
      ]) : [],
      empty: "No turnaround step is selected. Choose working capital steps, exits, debt terms or new projects to compare them with the baseline.",
    },
    {
      title: "Data completeness", columns: [["Record", 34], ["Status", 26], ["Effect on this report", 40]],
      rows: [
        ...itemKeys.map(key => [text(profileItems[key].label), text(states[readiness[key]][0], states[readiness[key]][1]), text(details[readiness[key]])]),
        [text("Covenants"), data.covenants.length ? text(pending ? "PARTLY ASSESSED" : "ASSESSED", pending ? "watch" : "good") : text("NOT ASSESSED", "watch"),
          text(!data.covenants.length ? covenantsNotAssessed + ". No covenant terms are on file."
            : pending ? pending + " of " + data.covenants.length + " wait for a verified statement" : data.covenants.length + " covenants tested")],
      ],
    },
    {
      title: "Reconciliation and open items", columns: [["Item", 34], ["Status", 22], ["Detail", 44]],
      rows: [
        ...(differs ? [[text("Balance sheet debt and loan ledger"), text(gap.status === "required" ? "UNRECONCILED" : "EXPLAINED", gap.status === "required" ? "bad" : "good"),
          text("Balance sheet " + cr(gap.balanceSheetDebt) + ", loan ledger " + cr(gap.loanLedgerDebt) + ", difference " + cr(gap.unreconciledDebtDifference))]] : []),
        ...issues.map(issue => [text(issue.title), text("REVIEW", "watch"), text(issue.detail)]),
      ],
      empty: gap.status === "balanced" ? "Balance sheet debt matches the loan ledger, and no other difference is open." : "No open difference was found in the verified records.",
    },
  ];
}

/** Weeks already closed, with what was projected for each. */
export function completedTable({ completed }: Pick<Forecast, "completed">): Table {
  return {
    title: "Completed weeks: actual against forecast",
    columns: [["Start", 17], ["Forecast in", 14], ["Actual in", 14], ["Forecast out", 14], ["Actual out", 13], ["Net variance", 14], ["Close", 14]],
    rows: completed.map(row => [
      text(row.weekStart), figure(row.variance.forecastReceipts), figure(row.receipts), figure(row.variance.forecastOutflows), figure(row.outflows),
      figure(row.variance.net, "amount", Number(row.variance.net) < 0 ? "bad" : "good"), figure(row.closingCash),
    ]),
  };
}

export function forecastSources({ weeks }: Pick<Forecast, "weeks">): Table {
  const count = (flow: "inflows" | "operatingOutflows" | "debtService", source: ForecastSource) => figure(weeks.filter(row => row.sources[flow] === source).length, "integer");
  const flows = [["Receipts", "inflows"], ["Operating outflows", "operatingOutflows"], ["Debt service", "debtService"]] as const;
  return {
    title: "Where each week's figures come from",
    columns: [["Cash flow", 31], [sourceNames.contractual, 23], [sourceNames.historical, 23], [sourceNames.user, 23]],
    rows: flows.map(([label, flow]) => [text(label), count(flow, "contractual"), count(flow, "historical"), count(flow, "user")]),
  };
}

const actionTones = { continue: "good", approve: "good", defer: "watch", exit: "bad" } as const;

export function capitalTables({ projects }: Data, { claims, limits, allocation }: TurnaroundView): Table[] {
  const names = new Map(projects.map(row => [row.id, row.name]));
  const conflict = conflictText(allocation);
  return [
    {
      title: "Continue, defer or exit", columns: [["Project", 31], ["Advice", 14], ["Value kept", 16], ["Value sold", 16], ["Reason", 23]],
      rows: claims.review.recommendations.map(row => [
        text(names.get(row.projectId)!), text(row.action.toUpperCase(), actionTones[row.action]), figure(row.holdValue), figure(row.exitValue), text(projectReason(row)),
      ]),
    },
    {
      title: "New project allocation", columns: [["Proposal", 27], ["Decision", 14], ["Capital", 14], ["NPV", 14], ["Reason", 31]],
      rows: claims.allocation.decisions.map(row => [
        text(row.proposal.name), text(row.action === "approve" ? "APPROVE" : "DEFER", actionTones[row.action]),
        figure(row.proposal.capitalRequired), figure(row.proposal.npv), text(proposalReasons(row, claims.allocation, limits).join(" ")),
      ]),
      empty: "No new projects are proposed.",
    },
    {
      title: conflict ? "Cash allocation conflict" : "Cash allocation", columns: [["Source or use", 34], ["Module", 22], ["Amount", 22], ["Balance", 22]],
      rows: [
        ...allocation.entries.filter(row => row.key === "opening" || Number(row.amount) !== 0).map(row => [
          text(entryNames[row.key]), text(moduleNames[row.module]), figure(row.key === "opening" && allocation.status === "unverified" ? null : row.amount), figure(row.balance),
        ]),
        [text("Minimum cash reserve"), text(moduleNames.capital), figure(allocation.reserve), figure(allocation.closing)],
        [text("Shortfall"), text(conflict ? "CONFLICT" : allocation.status === "unverified" ? "CASH NOT VERIFIED" : "NONE", conflict ? "bad" : allocation.status === "unverified" ? "watch" : "good"),
          figure(allocation.shortfall, "amount", conflict ? "bad" : undefined), text("")],
      ],
    },
  ];
}

type Proposals = {
  loans: Data["loans"];
  terms: DebtScenarioInput | null;
  impact: Pick<Impact, "allocations" | "covenants">;
  outcomes: ReturnType<typeof compareRestructuring> | null;
  cost: LifetimeCost | null;
};

export function proposalTables({ loans, terms, impact, outcomes, cost }: Proposals): Table[] {
  const assessed = impact.covenants.length > 0;
  const keys = ["baseline", "rate", "tenure", "combined"] as const;
  const compare = (label: string, read: (row: ScenarioOutcome) => Cell) => [text(label), ...keys.map(key => outcomes?.[key] ? read(outcomes[key]!) : figure("Not set", "integer"))];
  const best = outcomes && recommendStrategy(outcomes);
  const lenders = new Map(loans.map(loan => [loan.id, loan.lenderName]));
  const interest = new Map(cost?.facilities.map(row => [row.loanId, row]));
  // A lender with its own terms never takes the common ones.
  const own = (id: string): LenderTerms => terms?.facilities?.[id] as LenderTerms | undefined
    ?? (terms && (!terms.loanId || terms.loanId === id)
      ? { ...noTerms, rateReductionBps: Number(terms.rateReductionBps), tenureExtensionMonths: terms.tenureExtensionMonths } : noTerms);
  return [
    {
      title: "Restructuring options", columns: [["Measure", 32], ["Baseline", 17], ["Rate cut", 17], ["Extension", 17], ["Combined plan", 17]],
      rows: outcomes ? [
        compare("Monthly debt service", row => figure(row.monthlyDebtService)),
        compare("DSCR", row => figure(row.dscr, "multiple")),
        compare("Breached covenants", row => assessed ? figure(row.breachedCovenants, "integer", row.breachedCovenants ? "bad" : "good") : figure("Not assessed", "integer")),
        compare("Lifetime interest", row => figure(row.lifetimeInterest)),
        compare("Fees", row => figure(row.fees)),
        compare("Balance due at maturity", row => figure(row.dueAtMaturity)),
        compare("Lifetime cost against baseline", row => figure(row.extraCost)),
      ] : [],
      empty: "Save new terms in Debt Lab to compare them with the current baseline.",
    },
    {
      title: "Recommended strategy", columns: [["Option", 26], ["Why", 74]],
      rows: best ? [[text(strategyNames[best.key], "good"), text(strategyReason(best, assessed))]] : [],
      empty: "No restructuring terms are selected, so no strategy is recommended.",
    },
    {
      title: "Proposal to each lender", columns: [["Lender", 24], ["Terms to request", 28], ["Repaid", 12], ["Monthly now", 12], ["Proposed", 12], ["Interest", 12]],
      rows: terms ? impact.allocations.map(row => {
        const request = describeTerms(own(row.loanId));
        const repaid = Number(row.principalPaydown) > 0;
        return [
          text(lenders.get(row.loanId)!), text(request === "original terms" ? repaid ? "No change of terms after the repayment" : "No change" : request[0]!.toUpperCase() + request.slice(1)),
          figure(row.principalPaydown), figure(row.beforeMonthlyPayment), figure(row.afterMonthlyPayment), figure(interest.get(row.loanId)?.interestAfter ?? null),
        ];
      }) : [],
      empty: "No restructuring terms are selected.",
    },
  ];
}

export function trendSection({ history, readiness }: Data): Section {
  const trends = analyzeTrends(history);
  const { years, patterns } = trends;
  const latest = years.at(-1);
  const enough = years.length > 1;
  const width = enough ? Math.floor(42 / years.length) : 42;
  const format = { amount: "amount", percent: "percent", multiple: "multiple" } as const;
  return {
    number: "05", title: "Historical Performance", sheet: "05_Historical_Trends",
    summary: [
      ["Years compared", text(String(years.length))],
      ["Latest close", text(latest?.label ?? "—")],
      ["Adverse trends", enough ? text(String(patterns.length), patterns.length ? "watch" : "good") : text("—")],
    ],
    note: enough ? "Each year uses its own verified statements. " + trendNotes(trends).join(" ")
      : "A comparison needs verified statements for at least two full years. " + (readiness.incomeStatement === "verified" ? "Confirm an earlier year in 00 DATA to add it." : "Confirm them in 00 DATA."),
    tables: [
      {
        title: "Multi-year comparison",
        columns: enough ? [["Measure", 21], ...years.map((year): [string, number] => [year.label, width]), ["Change", 26], ["Trend", 11]] : [["Measure", 100]],
        rows: enough ? tableMetrics.map(metric => {
          const change = latest!.changes?.[metric] ?? null;
          const share = change && trendPct(change);
          return [
            text(trendLabels[metric]), ...years.map(year => figure(year.values[metric], format[trendMetrics[metric].unit])),
            text(change ? trendDelta(metric, change) + (share && trendMetrics[metric].unit === "amount" ? " (" + share + ")" : "") : "—"),
            text(!change ? "—" : change.favourable === null ? "Steady" : change.favourable ? "Better" : "Worse",
              change && change.favourable !== null ? change.favourable ? "good" : "bad" : undefined),
          ];
        }) : [],
        empty: "Two verified years are needed for this comparison.",
      },
      {
        title: "Key trends", columns: [["Trend", 32], ["Severity", 14], ["Evidence", 54]],
        rows: patterns.map(row => [text(patternTitle(row)), text(row.severity.toUpperCase(), row.severity === "critical" ? "bad" : "watch"), text(patternEvidence(row, latest!))]),
        empty: enough ? "No adverse trend was found in the latest year." : "Trends appear once two years are verified.",
      },
    ],
    source: years.length ? "Verified annual statements for " + years.map(year => year.label).join(", ") : "No verified records for this section",
  };
}

export function riskSection(data: Data, { scorecard, baselineCash, impact }: TurnaroundView): Section {
  const { portfolio } = data;
  const risks = rankRisks({
    scorecard, statement: data.statement, loans: data.loans, covenants: impact.covenants, weeks: baselineCash?.weeks ?? null,
    projects: portfolio.projects, waccPct: portfolio.companyWaccPct, trends: analyzeTrends(data.history),
  });
  const critical = risks.filter(row => row.severity === "critical").length;
  return {
    number: "06", title: "Top Risks & Root Causes", sheet: "06_Risks",
    summary: [
      ["Risks listed", text(String(risks.length))],
      ["Critical", text(String(critical), critical ? "bad" : "good")],
      ["Act first in", text(risks[0] ? moduleNames[risks[0].targetModule] : "—")],
    ],
    note: "Up to five risks at the verified baseline, before any turnaround step. Critical risks come first, then those that can stop payments soonest. "
      + "Each root cause is the verified figure that contributes most.",
    tables: [{
      title: "Ranked risks", columns: [["Rank", 8], ["Risk", 21], ["Evidence", 33], ["Root cause", 25], ["Act in", 13]],
      rows: risks.map((risk, index) => {
        const { title, evidence, cause } = describeRisk(risk);
        return [text(String(index + 1), risk.severity === "critical" ? "bad" : "watch"), text(title), text(evidence), text(cause), text(moduleNames[risk.targetModule])];
      }),
      empty: "No material risk was found in the verified records.",
    }],
    source: "Engine results from the verified statements, ledgers and cash schedule",
  };
}

export function actionSection(data: Data, view: TurnaroundView): Section {
  const { controls, combinedCash, claims, exits, allocation, impact, terms, horizon } = view;
  const reach = terms && planReach(data.loans.map(loan => ({ ...loan, remainingMonths: loan.remainingMonths ?? 0 })), terms, impact);
  const pending = unassessedCovenants(data.covenants, data.statement).length;
  const released = combinedCash?.unlockBreakdown ?? { receivables: 0, inventory: 0, payables: 0 };
  const steps = buildActionPlan({
    missingRecords: itemKeys.filter(key => data.readiness[key] === "missing" || data.readiness[key] === "renewal").length,
    debtUnreconciled: data.debtPosition.status === "required",
    covenants: { onFile: data.covenants.length, pending, breached: impact.before.breachedCovenants }, hasForecast: data.survival !== null,
    recovery: { days: { receivables: controls.arTightenDays, inventory: controls.inventoryCutDays, payables: controls.apStretchDays }, cash: released },
    lenders: reach?.loanIds.length ? { count: reach.loanIds.length, monthlySaving: reach.monthlySaving } : null,
    exits: exits.receipts, claims, projects: data.projects, allocation,
  });
  const window = (days: ActionWindow, title: string): Table => ({
    title, columns: [["Action", 48], ["Owner", 25], ["Amount", 12], ["Basis", 15]],
    rows: steps.filter(row => row.window === days).map((step: PlannedAction) => [
      text(describeAction(step)), text(ownerNames[step.owner] + " (to confirm)"), figure(step.amount), text(step.amount === null ? "—" : actionAmount(step)),
    ]),
    empty: "No step falls in this period.",
  });
  const matured = view.forecast?.matured ?? [];
  const assumptions = [
    "Owners are suggested roles. Name a person and a date for each action before you adopt the plan.",
    "Figures marked " + sourceNames.historical + " spread the verified annual statement evenly over the year. Seasonal swings are not included.",
    "New loan terms run from the reporting close and take effect only when each lender agrees.",
    "Exit proceeds use the liquidation value in the project ledger, less any exit costs entered in 03 CAPITAL. No buyer has confirmed them.",
    "Approved projects are paid for in Week 1. Remaining capex on existing projects is held in the cash pool and is not in the weekly forecast.",
    ...(Number(view.afterHorizon) > 0 ? [cr(view.afterHorizon) + " of exit proceeds arrives after Week " + horizon + ", so the closing balance leaves it out."] : []),
    ...(matured.length ? ["No repayment is forecast for " + matured.join(", ") + ", because the loan has passed its maturity date."] : []),
  ];
  return {
    number: "07", title: "30 / 60 / 90-Day Action Plan", sheet: "07_Action_Plan",
    summary: ([[30, "First 30 days"], [60, "Days 31 to 60"], [90, "Days 61 to 90"]] as const)
      .map(([days, label]) => [label, text(steps.filter(row => row.window === days).length + " actions")]),
    note: view.hasPlan ? "The steps follow from the selected working capital, exit, debt and investment choices."
      : "No turnaround step is selected yet, so this plan covers records, monitoring and the reviews that the verified figures call for.",
    tables: [
      window(30, "First 30 days"), window(60, "Days 31 to 60"), window(90, "Days 61 to 90"),
      { title: "Assumptions and limitations", columns: [["What this plan relies on", 100]], rows: assumptions.map(line => [text(line)]) },
    ],
    source: "Selected turnaround plan and verified records",
  };
}

const statementNames = { balance_sheet: "Balance sheet", income_statement: "Income statement", cash_flow: "Cash flow statement" };
const field = (value: unknown) => typeof value === "string" && value ? value : "—";
/** Always UTC, so every reader of the file sees the same time. */
const stamp = (value: string | null | undefined) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "Not recorded";

export function appendixSection(data: Data): Section {
  const { financialStatements, documents, sources, company, loans, projects, survival } = data;
  const confirmed = new Map(documents.map(row => [row.id, row]));
  const demo = company.isDemo;
  const files = (rows: readonly { id: string }[]) => {
    const names = new Set(rows.flatMap(row => Object.values(sources[row.id] ?? {}).map(entry => entry.fileName)));
    return demo ? "Synthetic demo data" : names.size ? [...names].join(", ") : "Entered in Data Hub";
  };
  const verified = financialStatements.filter(row => row.isVerified && row.lineItemsJson?.scope === "consolidated")
    .sort((a, b) => field(b.lineItemsJson?.periodEnd).localeCompare(field(a.lineItemsJson?.periodEnd)));
  const ledgers = ([["Loan ledger", loans], ["Project ledger", projects], ["Weekly cash schedule", survival ? [survival] : []]] as const).filter(([, rows]) => rows.length);
  const latest = documents.map(row => row.verifiedAt ?? "").sort().at(-1);
  return {
    number: "08", title: "Source Documents", sheet: "08_Sources",
    summary: [
      ["Statements", text(String(verified.length))],
      ["Documents confirmed", text(demo ? "Demo data" : String(documents.length))],
      ["Last confirmation", text(demo ? "—" : latest ? stamp(latest).slice(0, 10) : "—")],
    ],
    note: demo ? "This company is synthetic. Its figures come from the built-in demo profile, not from uploaded documents."
      : "Only confirmed records enter this report. Times are when a reviewer confirmed each document, shown in UTC.",
    tables: [
      {
        title: "Verified statements", columns: [["Statement", 21], ["Period", 10], ["From", 13], ["To", 13], ["Source file", 25], ["Confirmed", 18]],
        rows: verified.map(row => [
          text(statementNames[row.statementType]), text(row.periodLabel), text(field(row.lineItemsJson?.periodStart)), text(field(row.lineItemsJson?.periodEnd)),
          text(files([row])), text(demo ? "—" : stamp(confirmed.get(field(row.lineItemsJson?.documentId))?.verifiedAt)),
        ]),
        empty: "No statement is verified yet.",
      },
      {
        title: "Ledgers and cash schedule", columns: [["Record", 30], ["Entries", 14], ["Source file", 56]],
        rows: ledgers.map(([label, rows]) => [text(label), figure(rows.length, "integer"), text(files(rows))]),
        empty: "No ledger or cash schedule is verified yet.",
      },
      {
        title: "Confirmed documents", columns: [["Document", 62], ["Confirmed", 38]],
        rows: documents.map(row => [text(row.fileName), text(stamp(row.verifiedAt))]),
        empty: demo ? "The demo profile has no uploaded documents." : "No uploaded document has been confirmed.",
      },
    ],
    source: demo ? "Built-in synthetic profile" : "Data Hub confirmation history",
  };
}
