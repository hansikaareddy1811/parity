import { changesTerms } from "@/engine/debt";
import { datedLoans, simulateAvailableDebt, unassessedCovenants } from "@/engine/partial";
import { compareRestructuring, lifetimeCost } from "@/engine/restructuring";
import { simulateSurvival } from "@/engine/survival";
import { covenantMultiple, covenantStyle, num, pct } from "@/lib/format";
import { metricNames } from "@/lib/covenants";
import { describeTerms, emptyPlan, emptyTurnaround, noStress } from "@/lib/planning";
import { covenantsNotAssessed, requirements, type ProfileItem } from "@/lib/readiness";
import { readSavedTerms, turnaroundView, type SavedTerms } from "@/lib/turnaround";
import type { Workspace } from "@/lib/workspace";
import { refinanceSandbox, sandboxTurnaround } from "@/sandbox/compute";
import { historyFor } from "@/sandbox/history";
import type { ComputedSandboxState } from "@/sandbox/types";
import { figure, percent, text, type Cell, type Format, type Section } from "./cells";
import {
  actionSection, appendixSection, capitalTables, completedTable, executiveTables, forecastSources, headline, proposalTables, riskSection, trendSection,
} from "./plan-sections";

export { display, type Cell, type Format, type Section, type Table } from "./cells";

type TurnaroundView = ReturnType<typeof turnaroundView>;
// The browser preview and both print renderers use the same section builders.
export type ReportData = Omit<Workspace, "companies" | "scenarios" | "lastConfirmation" | "capitalPlan" | "turnaround">
  & Partial<Pick<Workspace, "capitalPlan" | "turnaround">>;

type Covenant = ComputedSandboxState["debt"]["covenants"][number];
function ratio(value: number | null, term?: Covenant, side: "before" | "after" = "after") {
  const cell = figure(value, "multiple");
  if (term) cell.comparison = covenantStyle(value, term.threshold,
    term[`${side}Status`] === "breach" ? term.operator : undefined);
  return cell;
}
const risk = { healthy: "good", watch: "watch", distressed: "bad" } as const;
const decisions = { exit: "bad", review: "watch", continue: "good" } as const;

// Cite only the records contributing to the section. No draft payloads enter the report.
function sources(data: ReportData, label: string, rows: { id: string }[]) {
  const files = new Map<string, Map<string, boolean>>();
  for (const row of rows) {
    const fields = data.sources?.[row.id];
    if (!fields) continue;
    for (const field of Object.values(fields)) {
      const locations = files.get(field.fileName) ?? new Map<string, boolean>();
      locations.set(field.location, field.corrected || locations.get(field.location) === true);
      files.set(field.fileName, locations);
    }
  }
  const cited = Array.from(files, ([name, locations]) => name + " / " +
    Array.from(locations, ([location, corrected]) => location + (corrected ? " (reviewed edit)" : "")).join(", "));
  return [label, ...cited].join(" · ");
}

// Keep the section in its place and name the records it needs. Never print an estimated figure.
function unavailable(data: ReportData, heading: Pick<Section, "number" | "title" | "sheet">, items: ProfileItem[], reason: string): Section {
  const rows = requirements(items, data.readiness);
  return {
    ...heading,
    summary: [
      ["Status", text(items.some(item => data.readiness[item] === "renewal") ? "Needs renewal" : "Data required", "watch")],
      ["Records verified", text(rows.filter(row => row.ready).length + " of " + rows.length)],
      ["Next step", text("00 DATA")],
    ],
    note: reason,
    tables: [{
      title: "Records required", columns: [["Record", 60], ["Status", 40]],
      rows: rows.map(row => [text(row.label), row.ready ? text("VERIFIED", "good") : text(data.readiness[row.item] === "renewal" ? "NEEDS RENEWAL" : "REQUIRED", "watch")]),
    }],
    source: "No verified records for this section",
  };
}

function health(data: ReportData, view: TurnaroundView, sandbox?: ComputedSandboxState): Section {
  const { scorecard, flags, financialStatements, statementIds, loans } = data;
  const { indicators, ratios, distressGrade, dscrBasis } = scorecard;
  const heading = { number: "01", title: "Executive Summary", sheet: "01_Executive_Summary" };
  const locked = Object.values(indicators).includes(null);
  if (Object.values(indicators).every(status => status === null)) {
    const section = unavailable(data, heading, ["balanceSheet", "incomeStatement", "cashFlow", "loanLedger"],
      "Each indicator is graded once its statement is verified. No grade is estimated.");
    return { ...section, tables: [...section.tables, ...executiveTables(data, view)] };
  }
  const signal = (key: keyof typeof indicators) => {
    const status = indicators[key];
    return status ? text(status.toUpperCase(), risk[status]) : text("DATA REQUIRED");
  };
  return {
    ...heading,
    summary: [
      ["Distress grade", text(distressGrade ?? "Not graded")],
      ["Working capital", figure(ratios.workingCapital)],
      ["Free cash flow", figure(ratios.freeCashFlow)],
    ],
    note: headline(view) + (sandbox ? "Projected grade under the selected assumptions. " : locked
      ? "A grade needs all six indicators. Those marked Data Required have no verified source for this period. "
      : "The grade combines six indicators. ") +
      "Debt service coverage uses " +
      (dscrBasis === "operatingCashFlow" ? "operating cash flow" : "EBITDA less capital spending") +
      " and annualized loan payments. A dash marks an unavailable measure.",
    tables: [
      {
        title: "Financial health", columns: [["Indicator", 26], ["Measure", 34], ["Value", 19], ["Status", 21]],
        rows: [
          [text("Liquidity"), text("Current ratio"), ratio(ratios.currentRatio), signal("liquidity")],
          [text("Solvency"), text("Debt to equity"), ratio(ratios.debtToEquity), signal("solvency")],
          [text("Profitability"), text("Net margin"), percent(ratios.netMarginPct), signal("profitability")],
          [text("Efficiency"), text("Asset turnover"), ratio(ratios.assetTurnover), signal("efficiency")],
          [text("Cash flow"), text("Free cash flow"), figure(ratios.freeCashFlow), signal("cashFlow")],
          [text("Debt servicing"), text("DSCR"), ratio(ratios.dscr, sandbox?.debt.covenants.find(c => c.metric === "DSCR")), signal("debtServicing")],
        ],
      },
      {
        title: "Priorities for management", columns: [["Priority", 15], ["Problem", 25], ["Recommended action", 60]],
        rows: flags.map((flag) => [
          text(flag.severity.toUpperCase(), flag.severity === "critical" ? "bad" : "watch"),
          text(flag.problem), text(flag.action),
        ]),
        empty: locked ? "No flags in the verified records. Some checks are waiting for data." : "No active red flags.",
      },
      ...executiveTables(data, view),
    ],
    source: sources(data, "Consolidated statements and loan ledger",
      [...financialStatements.filter((r) => statementIds.includes(r.id)), ...loans]),
  };
}

function survival(data: ReportData, view: TurnaroundView, sandbox?: ComputedSandboxState): Section {
  const profile = data.survival;
  const horizon = profile?.weeklyScheduleJson.length ?? 13;
  const heading = { number: "02", title: horizon + "-Week Survival Plan", sheet: "02_" + horizon + "Wk_Survival" };
  if (!profile) {
    return unavailable(data, heading, ["cashSchedule"], data.readiness.cashSchedule === "renewal"
      ? "The saved schedule starts before the " + data.periodLabel + " close, so its cash balances are not shown."
      : "The projection needs 13 weeks of receipts, operating outflows and debt service.");
  }
  const forecast = sandbox?.survival ?? simulateSurvival(profile, noStress);
  const plan = sandbox?.forecast ?? view.forecast!;
  const { adjustedWeeks: weeks, adjustedDayZeroWeek: dayZeroWeek, adjustedEndingCash: endingCash } = forecast;
  const controls = sandbox?.overlay.survivalControls;
  const schedule = profile.weeklyScheduleJson;
  return {
    ...heading,
    summary: [
      ["Starting cash", figure(Number(profile.startingCash))],
      ["Day Zero", dayZeroWeek === null ? text("Beyond " + horizon + " weeks", "good") : text("Week " + dayZeroWeek, "bad")],
      ["Week " + horizon + " close", figure(endingCash)],
    ],
    note: controls
      ? "Week 1 includes " + num(forecast.workingCapitalUnlocked) + " Cr in working capital released. " +
        "Revenue drop " + pct(controls.revenueDropPct) + ", collections delayed " + controls.arDelayDays +
        " days, receivables tightened " + controls.arTightenDays + " days, inventory cut " +
        controls.inventoryCutDays + " days and payables extended " + controls.apStretchDays + " days." +
        (plan.restructured ? " Debt service follows the restructured plan." : "")
      : "Baseline projection using scheduled receipts, operating outflows and debt payments. " +
        "The forecast excludes unsaved stress tests, project exits and the restructuring proposal.",
    tables: [{
      title: "Weekly cash balances", columns: [["Week", 8], ["Start", 18], ["Receipts", 14], ["Operating", 15], ["Service", 14], ["Net flow", 15], ["Close", 16]],
      rows: weeks.map((week, index) => [
        figure(week.week, "integer", dayZeroWeek === week.week ? "bad" : undefined),
        text(schedule[index]!.weekStart), figure(week.inflow), figure(week.outflow), figure(week.debtService),
        figure(week.netCashFlow), figure(week.endingCash),
      ]),
    }, ...(plan.completed.length ? [completedTable(plan)] : []), forecastSources(plan)],
    source: sources(data, (sandbox ? "Simulated cash schedule beginning " : "Verified cash schedule beginning ") +
      schedule[0]!.weekStart, [profile]),
  };
}

function capital(data: ReportData, view: TurnaroundView): Section {
  const { portfolio } = data;
  const { projects } = portfolio;
  const heading = { number: "03", title: "Projects, Exits & New Investment", sheet: "03_Project_Portfolio" };
  // An empty ledger prints its empty tables. Its totals are unknown, not zero.
  const total = (value: Cell["value"], format?: Format) => figure(projects.length ? value : null, format);
  return {
    ...heading,
    summary: [
      ["Capital invested", total(portfolio.totalInvested)],
      ["Underperforming", total(portfolio.underperformingCount, "integer")],
      ["Selected exit proceeds", total(portfolio.freedCashFromExits)],
    ],
    note: !projects.length ? "Project returns and exit proceeds need a verified project ledger. Add one in 00 DATA." : "Only a selected EXIT releases cash. Values use a five-year horizon at " + pct(portfolio.companyWaccPct) +
      " WACC. A dash indicates an undefined return. " +
      (projects.some((p) => p.roicBasis === "preTaxCashProxy") ? "ROIC uses pre-tax cash flow where NOPAT is unavailable." : ""),
    tables: [
      {
        title: "Decisions and potential proceeds",
        columns: [["Project", 31], ["Invested", 17], ["Exit value", 18], ["Verdict", 17], ["Decision", 17]],
        rows: projects.map((p) => [
          text(p.name), figure(p.totalInvested), figure(p.liquidationValue),
          text(p.verdict.toUpperCase(), decisions[p.verdict]), text(p.decision.toUpperCase(), decisions[p.decision]),
        ]),
      },
      {
        title: "Investment returns",
        columns: [["Project", 29], ["NPV", 16], ["IRR", 14], ["ROIC", 14], ["Risk / 10", 10], ["Performance", 17]],
        rows: projects.map((p) => [
          text(p.name), figure(p.npv), percent(p.irrPct), percent(p.roicPct), figure(p.riskScore, "integer"),
          text(p.performing ? "On target" : "Below target"),
        ]),
      },
      ...capitalTables(data, view),
    ],
    source: projects.length ? sources(data, "Verified project ledger and selected decisions", data.projects) : "No verified records for this section",
  };
}

// State both figures whenever the verified records disagree.
function debtGap({ debtPosition: gap }: ReportData) {
  if (gap.status !== "required" && gap.status !== "explained") return "";
  const explained = gap.status === "explained";
  return " The balance sheet reports " + num(gap.balanceSheetDebt) + " Cr of debt and the loan ledger totals " + num(gap.loanLedgerDebt)
    + " Cr, a difference of " + num(gap.unreconciledDebtDifference) + " Cr. "
    + (explained ? "The " + (gap.governs === "loan_ledger" ? "loan ledger" : "balance sheet") + " figure governs leverage ratios."
      + (gap.explanation?.note ? " Recorded explanation: " + gap.explanation.note : "") : "This difference has not been reconciled.");
}

function debt(data: ReportData, saved?: SavedTerms, sandbox?: ComputedSandboxState): Section {
  const heading = { number: "04", title: "Debt Restructuring", sheet: "04_Debt_Restructuring" };
  if (data.readiness.loanLedger === "missing") {
    return unavailable(data, heading, ["loanLedger"], "Exposure, repayments and maturities need a verified loan ledger.");
  }
  const facility = data.loans.find(loan => loan.id === saved?.loanId);
  const read = saved && readSavedTerms(saved, data.loans, data.portfolio.freedCashFromExits);
  // Terms that no longer fit the ledger are not applied. The section then shows the contractual baseline.
  const orphaned = read?.state === "orphaned";
  const assumptions = read?.state === "ready" ? saved : undefined;
  const pending = unassessedCovenants(data.covenants, data.statement);
  const rateReductionBps = assumptions?.rateReductionBps ?? 0;
  const tenureExtensionMonths = assumptions?.tenureExtensionMonths ?? 0;
  const facilities = assumptions?.facilities ?? {};
  const terms = read?.terms ?? { rateReductionBps, tenureExtensionMonths, principalPaydownFromCash: 0 };
  const simulate = (next: typeof terms) => sandbox ? refinanceSandbox(sandbox, next).debt : simulateAvailableDebt(data.loans, data.covenants, data.statement, next);
  const impact = sandbox?.debt ?? simulate(terms);
  // The baseline has nothing to compare, so only a scenario shows its lifetime cost.
  const dated = assumptions && data.loans.length ? datedLoans(data.loans) : null;
  const cost = dated && {
    before: lifetimeCost(dated, { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 }),
    after: lifetimeCost(dated, terms),
  };
  const outcomes = dated && compareRestructuring(dated, terms, simulate);
  const { before, after } = impact;
  const dscr = impact.covenants.find(c => c.metric === "DSCR");
  const names = { ...metricNames, INTEREST_COVERAGE: "Interest cover" };
  const relief = impact.afterRelief;
  const lenders = new Map(data.loans.map((loan) => [loan.id, loan.lenderName]));
  const breaches = (count: number) => impact.covenants.length ? figure(count, "integer") : figure("Not assessed", "integer");
  return {
    ...heading,
    summary: [
      ["Rate cut", text(rateReductionBps + " bps")],
      ["Tenure extension", text(tenureExtensionMonths + " mo")],
      ["Exit cash applied", figure(impact.appliedPaydown)],
    ],
    note: (assumptions
      ? (sandbox ? "Simulated terms. " : "Saved terms recalculated against the current profile. ") +
        (facility ? "The new terms apply to " + facility.lenderName + " only. " : "") +
        (Object.keys(facilities).length ? "Lenders with their own terms are listed below. " : "") +
        (relief ? "Monthly debt service averages the next 12 months. It becomes " + num(relief.monthlyDebtService) + " Cr once relief ends after month "
          + relief.months + ". " : "") +
        (Number(impact.cashFromBalance) ? "Prepayments and fees use " + num(impact.cashFromBalance) + " Cr of company cash. " : "") +
        (sandbox?.refinancedPrincipal
          ? num(sandbox.refinancedPrincipal) + " Cr of current principal moves beyond 12 months and remains outstanding. "
          : "") +
        (assumptions.applyFreedCash
          ? "Current exit proceeds repay the highest-rate loans first. Unapplied proceeds total " + num(impact.unappliedCash) + " Cr."
          : "No project proceeds are applied.")
      : orphaned ? "Verified baseline. The saved terms are not applied because their facility is no longer in the loan ledger."
      : saved ? "Verified baseline. The saved terms are not applied because a loan has no remaining term at this close."
        : "Verified baseline. Before and after match because no restructuring scenario is selected.") + debtGap(data),
    tables: [
      {
        title: "Portfolio impact", columns: [["Measure", 44], ["Before", 28], ["After", 28]],
        rows: [
          [text("Total debt"), figure(before.totalDebt), figure(after.totalDebt)],
          [text("Monthly debt service"), figure(before.monthlyDebtService), figure(after.monthlyDebtService)],
          [text("DSCR"), ratio(before.dscr, dscr, "before"), ratio(after.dscr, dscr)],
          [text("Breached covenants"), breaches(before.breachedCovenants), breaches(after.breachedCovenants)],
          ...(cost ? [
            [text("Total lifetime interest"), figure(cost.before.interest), figure(cost.after.interest)],
            [text("Restructuring and prepayment fees"), figure(0), figure(impact.fees)],
          ] : []),
        ],
      },
      ...(Object.keys(facilities).length ? [{
        title: "Terms by lender", columns: [["Lender", 30], ["Proposed terms", 52], ["Fee", 18]] as [string, number][],
        rows: impact.allocations.flatMap(row => {
          const own = facilities[row.loanId];
          return own ? [[text(lenders.get(row.loanId)!), text(describeTerms(own)), figure(row.fee)]] : [];
        }),
      }] : []),
      {
        title: "Loan allocation", columns: [["Lender", 30], ["Before", 15], ["Paydown", 14], ["After", 15], ["New rate", 12], ["Monthly", 14]],
        rows: impact.allocations.map((a) => [
          text(lenders.get(a.loanId)!), figure(a.beforePrincipal), figure(a.principalPaydown),
          figure(a.afterPrincipal), percent(a.afterRatePct), figure(a.afterMonthlyPayment),
        ]),
      },
      {
        title: "Covenant review", columns: [["Lender", 25], ["Covenant", 19], ["Limit", 13], ["Before", 13], ["After", 13], ["Status", 17]],
        empty: covenantsNotAssessed + ". No covenant terms are on file.",
        rows: [...impact.covenants.map((c) => [
          text(c.loanName), text(names[c.metric]), text((c.operator === "GTE" ? ">= " : "<= ") + covenantMultiple(c.threshold)),
          ratio(c.beforeValue, c, "before"), ratio(c.afterValue, c),
          c.afterReason === "unavailable" ? text("REVIEW", "watch")
            : text(c.cured ? "CURED" : c.afterStatus.toUpperCase(), c.afterStatus === "breach" ? "bad" : "good"),
        ]), ...pending.map(term => [
          text(lenders.get(term.loanId) ?? "—"), text(names[term.metric]),
          text((term.operator === "GTE" ? ">= " : "<= ") + covenantMultiple(Number(term.thresholdValue))),
          ratio(null), ratio(null), text("NOT ASSESSED"),
        ])],
      },
      ...proposalTables(changesTerms(terms) ? { loans: data.loans, terms, impact, outcomes, cost: cost?.after ?? null }
        : { loans: data.loans, terms: null, impact, outcomes: null, cost: null }),
    ],
    source: sources(data, "Verified loan ledger and covenant terms", data.loans),
  };
}

export function reportSections(data: ReportData, scenarioId: string, scenario: string,
  assumptions?: SavedTerms, sandbox?: ComputedSandboxState) {
  // One plan supplies every section, so the summary, the cash pool and the action plan always agree.
  const plan = data.turnaround?.plan ?? emptyTurnaround;
  const view = sandbox ? sandboxTurnaround(sandbox) : turnaroundView({
    base: data, projects: data.projects, portfolio: data.portfolio, capital: data.capitalPlan?.plan ?? emptyPlan, forecast: plan, controls: plan.controls,
    terms: assumptions ? readSavedTerms(assumptions, data.loans, data.portfolio.freedCashFromExits).terms : null,
  });
  const partial = data.scorecard.distressGrade === null || !data.survival || !data.projects.length;
  return {
    company: data.company.name,
    period: (data.periodLabel ? data.periodLabel + " · Consolidated" : "Period not verified") + " · " + data.company.currency + " in crores",
    status: data.company.isDemo ? "Synthetic demo" : partial ? "Partial profile" : "Verified profile",
    scenario,
    scenarioId,
    sections: [
      health(data, view, sandbox), survival(data, view, sandbox), capital(data, view), debt(data, assumptions, sandbox),
      trendSection(data), riskSection(data, view), actionSection(data, view), appendixSection(data),
    ],
  };
}

export type Report = ReturnType<typeof reportSections>;

export function sandboxReport(computed: ComputedSandboxState, scenarioName: string): Report {
  const { base, workspace, scorecard, flags, portfolio, overlay, profile } = computed;
  return reportSections({
    ...base, scorecard, flags, portfolio, survival: profile, sources: {}, documents: [],
    history: historyFor(workspace.company.id, base.periodLabel),
    projects: workspace.projects, financialStatements: workspace.financialStatements,
  }, "sandbox", scenarioName, overlay.debtControls, computed);
}
