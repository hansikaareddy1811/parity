import { simulateDebt } from "@/engine/debt";
import { simulateSurvival } from "@/engine/survival";
import { covenantMultiple, covenantStyle, multiple, num, pct } from "@/lib/format";
import type { Workspace } from "@/lib/workspace";
import type { ComputedSandboxState } from "@/sandbox/types";

// The browser preview and both print renderers use the same section builders.
type ReportData = Omit<Workspace, "companies" | "scenarios" | "lastConfirmation">;
type Terms = Pick<Workspace["scenarios"][number]["assumptionsJson"],
  "rateReductionBps" | "tenureExtensionMonths" | "applyFreedCash">;

type Tone = "good" | "watch" | "bad";
export type Format = "text" | "amount" | "percent" | "multiple" | "integer";
export type Cell = { value: number | string | null; format: Format; tone?: Tone; comparison?: ReturnType<typeof covenantStyle> };
export type Table = {
  title: string;
  // Headers and percentage widths of the shared print columns.
  columns: [string, number][];
  rows: Cell[][];
  empty?: string;
};
export type Section = {
  number: string;
  title: string;
  sheet: string;
  summary: [string, Cell][];
  note: string;
  tables: Table[];
  source: string;
};

const text = (value: string, tone?: Tone): Cell => ({ value, format: "text", tone });
const figure = (value: Cell["value"], format: Format = "amount", tone?: Tone): Cell =>
  ({ value, format, tone });
type Covenant = ComputedSandboxState["debt"]["covenants"][number];
function ratio(value: number | null, term?: Covenant, side: "before" | "after" = "after") {
  const cell = figure(value, "multiple");
  if (term) cell.comparison = covenantStyle(value, term.threshold,
    term[`${side}Status`] === "breach" ? term.operator : undefined);
  return cell;
}
const percent = (value: number | null) => figure(value, "percent");
const risk = { healthy: "good", watch: "watch", distressed: "bad" } as const;
const decisions = { exit: "bad", review: "watch", continue: "good" } as const;

export function display(cell: Cell) {
  const { value, format } = cell;
  if (value === null) return "—";
  switch (format) {
    case "amount": return num(value);
    case "percent": return pct(value);
    case "multiple": return multiple(value, cell.comparison);
    default: return String(value);
  }
}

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

function health(data: ReportData, sandbox?: ComputedSandboxState): Section {
  const { scorecard, flags, financialStatements, statementIds, loans } = data;
  const { indicators, ratios, distressGrade, dscrBasis } = scorecard;
  const signal = (key: keyof typeof indicators) => text(indicators[key].toUpperCase(), risk[indicators[key]]);
  return {
    number: "01", title: "Executive Health Diagnosis", sheet: "01_Health_Summary",
    summary: [
      ["Distress grade", text(distressGrade)],
      ["Working capital", figure(ratios.workingCapital)],
      ["Free cash flow", figure(ratios.freeCashFlow)],
    ],
    note: (sandbox ? "Projected grade under the selected assumptions. " : "The grade combines six indicators. ") +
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
        empty: "No active red flags.",
      },
    ],
    source: sources(data, "Consolidated statements and loan ledger",
      [...financialStatements.filter((r) => statementIds.includes(r.id)), ...loans]),
  };
}

function survival(data: ReportData, sandbox?: ComputedSandboxState): Section {
  const forecast = sandbox?.survival ?? simulateSurvival(data.survival, {
    revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0,
  });
  const { adjustedWeeks: weeks, adjustedDayZeroWeek: dayZeroWeek, adjustedEndingCash: endingCash } = forecast;
  const controls = sandbox?.overlay.survivalControls;
  const schedule = data.survival.weeklyScheduleJson;
  return {
    number: "02", title: "13-Week Survival Plan", sheet: "02_13Wk_Survival",
    summary: [
      ["Starting cash", figure(Number(data.survival.startingCash))],
      ["Day Zero", dayZeroWeek === null ? text("Beyond 13 weeks", "good") : text("Week " + dayZeroWeek, "bad")],
      ["Week 13 close", figure(endingCash)],
    ],
    note: controls
      ? "Week 1 includes " + num(forecast.workingCapitalUnlocked) + " Cr in working capital released. " +
        "Revenue drop " + pct(controls.revenueDropPct) + ", collections delayed " + controls.arDelayDays +
        " days, receivables tightened " + controls.arTightenDays + " days, inventory cut " +
        controls.inventoryCutDays + " days and payables extended " + controls.apStretchDays + " days."
      : "Baseline projection using scheduled receipts, operating outflows and debt payments. " +
        "The forecast excludes unsaved stress tests, project exits and the restructuring proposal.",
    tables: [{
      title: "Weekly cash balances", columns: [["Week", 8], ["Start", 18], ["Receipts", 14], ["Operating", 15], ["Service", 14], ["Net flow", 15], ["Close", 16]],
      rows: weeks.map((week, index) => [
        figure(week.week, "integer", dayZeroWeek === week.week ? "bad" : undefined),
        text(schedule[index]!.weekStart), figure(week.inflow), figure(week.outflow), figure(week.debtService),
        figure(week.netCashFlow), figure(week.endingCash),
      ]),
    }],
    source: sources(data, (sandbox ? "Simulated cash schedule beginning " : "Verified cash schedule beginning ") +
      schedule[0]!.weekStart, [data.survival]),
  };
}

function capital(data: ReportData): Section {
  const { portfolio } = data;
  const { projects } = portfolio;
  return {
    number: "03", title: "Capital Exit Summary", sheet: "03_Project_Portfolio",
    summary: [
      ["Capital invested", figure(portfolio.totalInvested)],
      ["Underperforming", figure(portfolio.underperformingCount, "integer")],
      ["Selected exit proceeds", figure(portfolio.freedCashFromExits)],
    ],
    note: "Only a selected EXIT releases cash. Values use a five-year horizon at " + pct(portfolio.companyWaccPct) +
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
    ],
    source: sources(data, "Verified project ledger and selected decisions", data.projects),
  };
}

function debt(data: ReportData, assumptions?: Terms, sandbox?: ComputedSandboxState): Section {
  const rateReductionBps = assumptions?.rateReductionBps ?? 0;
  const tenureExtensionMonths = assumptions?.tenureExtensionMonths ?? 0;
  // A saved election uses current exit decisions, exactly as in Debt Lab.
  const impact = sandbox?.debt ?? simulateDebt(data.loans, data.covenants, data.statement, {
    rateReductionBps, tenureExtensionMonths,
    principalPaydownFromCash: assumptions?.applyFreedCash ? data.portfolio.freedCashFromExits : 0,
  });
  const { before, after } = impact;
  const dscr = impact.covenants.find(c => c.metric === "DSCR");
  const names = { DSCR: "DSCR", DEBT_TO_EQUITY: "Debt to equity", CURRENT_RATIO: "Current ratio", INTEREST_COVERAGE: "Interest cover" };
  const lenders = new Map(data.loans.map((loan) => [loan.id, loan.lenderName]));
  return {
    number: "04", title: "Debt Restructuring", sheet: "04_Debt_Restructuring",
    summary: [
      ["Rate cut", text(rateReductionBps + " bps")],
      ["Tenure extension", text(tenureExtensionMonths + " mo")],
      ["Exit cash applied", figure(impact.appliedPaydown)],
    ],
    note: assumptions
      ? (sandbox ? "Simulated terms. " : "Saved terms recalculated against the current profile. ") +
        (sandbox?.refinancedPrincipal
          ? num(sandbox.refinancedPrincipal) + " Cr of current principal moves beyond 12 months and remains outstanding. "
          : "") +
        (assumptions.applyFreedCash
          ? "Current exit proceeds repay the highest-rate loans first. Unapplied proceeds total " + num(impact.unappliedCash) + " Cr."
          : "No project proceeds are applied.")
      : "Verified baseline. Before and after match because no restructuring scenario is selected.",
    tables: [
      {
        title: "Portfolio impact", columns: [["Measure", 44], ["Before", 28], ["After", 28]],
        rows: [
          [text("Total debt"), figure(before.totalDebt), figure(after.totalDebt)],
          [text("Monthly debt service"), figure(before.monthlyDebtService), figure(after.monthlyDebtService)],
          [text("DSCR"), ratio(before.dscr, dscr, "before"), ratio(after.dscr, dscr)],
          [text("Breached covenants"), figure(before.breachedCovenants, "integer"), figure(after.breachedCovenants, "integer")],
        ],
      },
      {
        title: "Loan allocation", columns: [["Lender", 30], ["Before", 15], ["Paydown", 14], ["After", 15], ["New rate", 12], ["Monthly", 14]],
        rows: impact.allocations.map((a) => [
          text(lenders.get(a.loanId)!), figure(a.beforePrincipal), figure(a.principalPaydown),
          figure(a.afterPrincipal), percent(a.afterRatePct), figure(a.afterMonthlyPayment),
        ]),
      },
      {
        title: "Covenant review", columns: [["Lender", 25], ["Covenant", 19], ["Limit", 13], ["Before", 13], ["After", 13], ["Status", 17]],
        rows: impact.covenants.map((c) => [
          text(c.loanName), text(names[c.metric]), text((c.operator === "GTE" ? ">= " : "<= ") + covenantMultiple(c.threshold)),
          ratio(c.beforeValue, c, "before"), ratio(c.afterValue, c),
          c.afterReason === "unavailable" ? text("REVIEW", "watch")
            : text(c.cured ? "CURED" : c.afterStatus.toUpperCase(), c.afterStatus === "breach" ? "bad" : "good"),
        ]),
      },
    ],
    source: sources(data, "Verified loan ledger and covenant terms", data.loans),
  };
}

export function reportSections(data: ReportData, scenarioId: string, scenario: string,
  assumptions?: Terms, sandbox?: ComputedSandboxState) {
  return {
    company: data.company.name,
    period: data.periodLabel + " · Consolidated · " + data.company.currency + " in crores",
    status: data.company.isDemo ? "Synthetic demo" : "Verified profile",
    scenario,
    scenarioId,
    sections: [health(data, sandbox), survival(data, sandbox), capital(data), debt(data, assumptions, sandbox)],
  };
}

export type Report = ReturnType<typeof reportSections>;

export function sandboxReport(computed: ComputedSandboxState, scenarioName: string): Report {
  const { base, workspace, scorecard, flags, portfolio, overlay } = computed;
  return reportSections({
    ...base, scorecard, flags, portfolio, sources: {},
    projects: workspace.projects, financialStatements: workspace.financialStatements,
  }, "sandbox", scenarioName, overlay.debtControls, computed);
}
