import { evaluatePortfolio, type PortfolioSummary } from "@/engine/capital";
import type { CovenantDTO, DebtScenarioInput, simulateDebt } from "@/engine/debt";
import { canRestructure, simulateAvailableDebt, type PartialScorecard, type Pillar } from "@/engine/partial";
import { compareOutcomes, exitCandidate, profitDrivers, rankLoanPressure, weakProjects } from "@/engine/priorities";
import type { IndicatorStatus } from "@/engine/ratios";
import type { RedFlag } from "@/engine/red-flags";
import { simulateSurvival } from "@/engine/survival";
import { analyzeTrends, type TrendAnalysis, type TrendChange, type TrendMetric } from "@/engine/trends";
import { covenantMultiple, money, multiple, pct } from "@/lib/format";
import type { HistoryPeriod } from "@/lib/prepare-workspace";
import { describeChange, patternEvidence, patternTitle, tableMetrics, trendLabels, trendNotes, trendValue } from "@/lib/trend-copy";
import type { Workspace } from "@/lib/workspace";
import { resolveQuestion, type Direction, type Resolution, type Subjects, type Topic } from "./copilot-intent";
import { actionLine, plain, proposalLine, sourceLine, type ModuleKey, type Proposal } from "./copilot-reply";

export const missing = "That figure is not in your verified financial profile. Check the reporting period and confirmed records in Data Hub.";

type Impact = Omit<ReturnType<typeof simulateDebt>, "before" | "after"> & Pick<ReturnType<typeof simulateAvailableDebt>, "before" | "after">;
type Field = keyof Workspace["statement"];
type Loan = Workspace["loans"][number];
type Covenant = {
  loanId: string; loanName: string; metric: CovenantDTO["metric"]; operator: CovenantDTO["operator"];
  threshold: number; value: number | null; status: "pass" | "breach"; unavailable: boolean;
};

/** Verified records with engine results. The demo supplies its live scenario and a private workspace its baseline. */
export interface BriefFacts {
  data: Pick<Workspace, "company" | "periodLabel" | "statement" | "loans" | "covenants" | "projects" | "sources" | "history" | "readiness" | "debtPosition">;
  scorecard: PartialScorecard;
  portfolio: PortfolioSummary;
  flags: RedFlag[];
  service: Impact["after"];
  covenants: Covenant[];
  cash: { id: string; week: number | null; weeks: number; opening: string; closing: number } | null;
  /** The visitor changed at least one control, so results describe a projection. */
  simulated: boolean;
  simulate: (terms: DebtScenarioInput) => Impact;
}

const unchanged: DebtScenarioInput = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };

export function workspaceFacts(data: Workspace): BriefFacts {
  const impact = simulateAvailableDebt(data.loans, data.covenants, data.statement, unchanged);
  const result = data.survival && simulateSurvival(data.survival, {
    revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0,
  });
  return {
    data, scorecard: data.scorecard, portfolio: data.portfolio, flags: data.flags, service: impact.before, simulated: false,
    covenants: impact.covenants.map(row => ({
      loanId: row.loanId, loanName: row.loanName, metric: row.metric, operator: row.operator, threshold: row.threshold,
      value: row.beforeValue, status: row.beforeStatus, unavailable: row.beforeReason === "unavailable",
    })),
    cash: result ? {
      id: data.survival!.id, week: result.adjustedDayZeroWeek, weeks: result.adjustedWeeks.length, opening: data.survival!.startingCash, closing: result.adjustedEndingCash,
    } : null,
    simulate: terms => simulateAvailableDebt(data.loans, data.covenants, data.statement, terms),
  };
}

const cr = (value: string | number | null) => value === null ? "unavailable" : money(value) + " Cr";
const pillarNames: Record<Pillar, string> = {
  liquidity: "Liquidity", solvency: "Solvency", profitability: "Profitability", efficiency: "Efficiency",
  cashFlow: "Cash flow", debtServicing: "Debt servicing",
};
const covenantNames = { DSCR: "DSCR", DEBT_TO_EQUITY: "debt to equity", CURRENT_RATIO: "current ratio", INTEREST_COVERAGE: "interest coverage" };
const pillarFields: Record<Pillar, Field[]> = {
  liquidity: ["currentAssets", "currentLiabilities"], solvency: ["totalDebt", "totalEquity"], profitability: ["netIncome", "revenue"],
  efficiency: ["revenue", "totalAssets"], cashFlow: ["operatingCashFlow", "capex"], debtServicing: ["operatingCashFlow", "ebitda", "interestExpense"],
};
const list = (items: string[]) => items.length < 2 ? items.join("") : items.slice(0, -1).join(", ") + " and " + items.at(-1);
const plural = (count: number, word: string) => count + " " + word + (count === 1 ? "" : "s");

const statementOf: Record<Field, HistoryPeriodRecord> = {
  currentAssets: "balance_sheet", currentLiabilities: "balance_sheet", inventory: "balance_sheet", totalDebt: "balance_sheet",
  totalEquity: "balance_sheet", totalAssets: "balance_sheet", revenue: "income_statement", costOfGoodsSold: "income_statement",
  ebitda: "income_statement", netIncome: "income_statement", interestExpense: "income_statement",
  operatingCashFlow: "cash_flow", capex: "cash_flow",
};
type HistoryPeriodRecord = keyof HistoryPeriod["records"];
const titles = { balance_sheet: "Balance Sheet", income_statement: "Income Statement", cash_flow: "Cash Flow Statement" };
const readable = (field: string) => field.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

/** Statement fields behind each trend figure. DSCR also cites the repayments. */
const trendFields: Record<TrendMetric, Field[]> = {
  revenue: ["revenue"], netIncome: ["netIncome"], netMarginPct: ["netIncome", "revenue"], totalDebt: ["totalDebt"],
  interestExpense: ["interestExpense"], operatingCashFlow: ["operatingCashFlow"], freeCashFlow: ["operatingCashFlow", "capex"],
  currentRatio: ["currentAssets", "currentLiabilities"], debtToEquity: ["totalDebt", "totalEquity"], dscr: ["operatingCashFlow"],
  ebitda: ["ebitda"], operatingMarginPct: ["ebitda", "revenue"], workingCapital: ["currentAssets", "currentLiabilities"],
};

/** Collects one answer. Every figure in a bullet arrives with the record it came from. */
function createBrief({ data }: BriefFacts) {
  const { company, sources, history, loans } = data;
  const bullets: string[] = [];
  const actions = new Map<ModuleKey, string>();
  const proposals: string[] = [];
  const cited = new Set<string>();
  const cite = (id: string, title: string, field: string, value: string, period = data.periodLabel) => {
    const entry = sources[id]?.[field];
    const where = entry ? entry.fileName + " · " + entry.location + (entry.corrected ? " · Reviewer correction" : "")
      : company.isDemo ? "Synthetic demo" : "Confirmed ledger";
    cited.add(sourceLine([title, readable(field), where, period ?? "Period not verified", value].join(" · ")));
  };
  const brief = {
    lead: "",
    bullet(...text: (string | null | false | undefined)[]) {
      const line = text.filter(Boolean).join(" ");
      if (line) bullets.push("• " + line);
    },
    act(key: ModuleKey, reason: string) { if (!actions.has(key)) actions.set(key, reason); },
    propose(value: Proposal, label: string) { proposals.push(proposalLine(value, label)); },
    fields(fields: Field[], period = history.at(-1)) {
      if (!period) return;
      for (const field of fields) {
        const value = period.statement[field];
        const id = period.records[statementOf[field]];
        if (field === "totalDebt" && period === history.at(-1) && period.governingDebt != null) brief.loans("principalOutstanding");
        if (value === null || !id) continue;
        cite(id, titles[statementOf[field]], field, cr(value), period.label);
      }
    },
    loans(...fields: ("principalOutstanding" | "monthlyRepayment" | "interestRatePct" | "maturityDate")[]) {
      for (const loan of loans) brief.loan(loan, ...fields);
    },
    loan(loan: Loan, ...fields: ("principalOutstanding" | "monthlyRepayment" | "interestRatePct" | "maturityDate")[]) {
      for (const field of fields) {
        const value = field === "interestRatePct" ? pct(loan[field]) : field === "maturityDate" ? loan[field] : cr(loan[field]);
        cite(loan.id, "Loan Ledger - " + plain(loan.lenderName), field, value);
      }
    },
    covenant(row: Covenant) {
      const term = data.covenants.find(item => item.loanId === row.loanId && item.metric === row.metric);
      cite(term?.id ?? row.loanId, "Covenants - " + plain(row.loanName), "thresholdValue",
        covenantNames[row.metric] + " " + (row.operator === "GTE" ? "≥ " : "≤ ") + multiple(row.threshold));
    },
    project(id: string) {
      const project = data.projects.find(item => item.id === id);
      if (!project) return;
      for (const field of ["annualRevenue", "operatingCosts", "initialInvestment", "additionalCapital", "remainingCapex", "liquidationValue"] as const) {
        cite(id, "Project Ledger - " + plain(project.name), field, cr(project[field]));
      }
    },
    cash({ id, opening, weeks }: NonNullable<BriefFacts["cash"]>) {
      cite(id, "Cash Forecast", "startingCash", cr(opening));
      cite(id, "Cash Forecast", "weeklyScheduleJson", "Weeks 1–" + weeks + " receipts, operating outflows and debt service");
    },
    trend(metrics: readonly TrendMetric[], labels: string[]) {
      cited.add(sourceLine("Historical Trends · " + labels.join(" → ") + " · " + metrics.map(key => trendLabels[key].replace(/^(?!EBITDA|DSCR)./, c => c.toLowerCase())).join(", ")));
      for (const period of history.filter(row => labels.includes(row.label))) {
        brief.fields([...new Set(metrics.flatMap(key => trendFields[key]))], period);
      }
      if (metrics.includes("dscr")) brief.loans("monthlyRepayment");
    },
    render() {
      if (!cited.size) return missing;
      return [brief.lead, ...bullets, ...proposals, ...[...actions].map(([key, reason]) => actionLine(key, reason)), ...cited].join("\n");
    },
  };
  return brief;
}
type Brief = ReturnType<typeof createBrief>;

function pillarReading(facts: BriefFacts, pillar: Pillar) {
  const { ratios: r } = facts.scorecard;
  switch (pillar) {
    case "liquidity": return ["Current ratio " + multiple(r.currentRatio), "healthy at 1.50× or more"];
    case "solvency": return [r.debtToEquity === null ? "Equity is zero or negative" : "Debt to equity " + multiple(r.debtToEquity), "healthy at 1.50× or less"];
    case "profitability": return ["Net margin " + pct(r.netMarginPct), "healthy at 5.00% or more"];
    case "efficiency": return ["Asset turnover " + multiple(r.assetTurnover), "healthy at 1.00× or more"];
    case "cashFlow": return ["Free cash flow " + cr(r.freeCashFlow) + " after operating cash flow of " + cr(r.operatingCashFlow), "healthy when neither is negative"];
    case "debtServicing": return ["DSCR " + multiple(r.dscr) + " and interest coverage " + multiple(r.interestCoverage), "healthy at 1.50× and 3.00× or more"];
  }
}

function pillarsAt(facts: BriefFacts, status: IndicatorStatus | null) {
  return (Object.keys(pillarNames) as Pillar[]).filter(key => facts.scorecard.indicators[key] === status);
}

const lever: Record<Pillar, [ModuleKey, string]> = {
  liquidity: ["survival", "Test faster collections and longer supplier terms."],
  solvency: ["debt", "Test a principal repayment funded by project exits."],
  profitability: ["capital", "Check which projects earn less than the cost of capital."],
  efficiency: ["capital", "Review capital tied up in low-return assets."],
  cashFlow: ["survival", "Test working capital releases against the weekly forecast."],
  debtServicing: ["debt", "Test a lower rate or longer repayment terms."],
};

function citePillars(brief: Brief, facts: BriefFacts, pillars: Pillar[]) {
  brief.fields([...new Set(pillars.flatMap(key => pillarFields[key]))]);
  if (pillars.includes("debtServicing")) brief.loans("monthlyRepayment");
}

function covenantLine(row: Covenant) {
  const value = row.unavailable ? "unavailable" : covenantMultiple(row.value, row.threshold, row.status === "breach" ? row.operator : undefined);
  return plain(row.loanName) + " " + covenantNames[row.metric] + " " + value + " against a "
    + (row.operator === "GTE" ? "minimum" : "maximum") + " of " + covenantMultiple(row.threshold);
}

const open: Partial<Record<ModuleKey, string>> = { survival: "02 SURVIVAL", capital: "03 CAPITAL", debt: "04 DEBT LAB" };

function risk(facts: BriefFacts, trends: TrendAnalysis) {
  const brief = createBrief(facts);
  const { cash, covenants, scorecard, flags, service, data } = facts;
  const distressed = pillarsAt(facts, "distressed");
  const watch = pillarsAt(facts, "watch");
  const measured = Object.values(scorecard.indicators).filter(Boolean).length;
  const breaches = covenants.filter(row => row.status === "breach");
  if (!measured && !cash && !data.loans.length && !data.projects.length) return missing;

  // Order by how soon each item can stop the company from paying its obligations.
  const urgent: [string, string][] = [];
  if (cash?.week != null) urgent.push(["the cash shortfall in Week " + cash.week, "Cash turns negative in Week " + cash.week + " of the " + cash.weeks + "-week forecast from an opening balance of " + cr(cash.opening) + "."]);
  if (breaches.length) urgent.push([plural(breaches.length, "breached covenant"), breaches.length + " of " + plural(covenants.length, "covenant") + " in breach. "
    + breaches.slice(0, 3).map(covenantLine).join(". ") + "." + (breaches.length > 3 ? " Another " + (breaches.length - 3) + " in Debt Lab." : "")]);
  if (scorecard.indicators.debtServicing === "distressed") urgent.push(["debt servicing pressure",
    pillarReading(facts, "debtServicing")[0] + ". Scheduled repayments total " + cr(service.monthlyDebtService) + " a month."]);
  const rest = distressed.filter(key => key !== "debtServicing");
  for (const key of rest) urgent.push([pillarNames[key].toLowerCase(), pillarNames[key] + " is distressed. " + pillarReading(facts, key).join(", ") + "."]);

  const grade = scorecard.distressGrade ? "Parity grades the " + (facts.simulated ? "current scenario " : "company ") + scorecard.distressGrade + ". " : "";
  brief.lead = grade + (urgent.length ? "Address " + urgent[0]![0] + " first" + (urgent.length > 1 ? ", then " + list(urgent.slice(1, 3).map(item => item[0])) : "") + "."
    : watch.length ? "No pillar is distressed and no assessed covenant is in breach. " + list(watch.map(key => pillarNames[key])) + (watch.length === 1 ? " is" : " are") + " on watch."
      : "The verified records show no distressed pillar, covenant breach or cash shortfall.");
  for (const [, text] of urgent) brief.bullet(text);
  if (watch.length) brief.bullet("On watch: " + watch.map(key => pillarReading(facts, key)[0]).join(". ") + ".");
  const capital = flags.find(flag => flag.id === "underperforming-capital");
  if (capital) brief.bullet(capital.problem + ". " + capital.impact + " " + plural(facts.portfolio.projects.filter(row => row.verdict === "exit").length, "project") + " carry an exit verdict.");
  if (trends.patterns.length) {
    const latest = trends.years.at(-1)!;
    brief.bullet("Emerging in " + latest.label + ": " + trends.patterns.map(patternTitle).join(". ") + ".");
    brief.trend([...new Set(trends.patterns.flatMap(row => row.metrics))], trends.years.slice(-2).map(row => row.label));
  }
  const unknown = pillarsAt(facts, null);
  if (unknown.length) brief.bullet("Not assessed: " + unknown.map(key => pillarNames[key]).join(", ") + ". Their records are not verified yet.");
  if (!cash) brief.bullet("No current 13-week cash schedule is on file, so a shortfall week cannot be confirmed.");
  if (!data.covenants.length) brief.bullet("No covenant terms are on file, so compliance is unknown.");

  if (cash) {
    brief.cash(cash);
    if (cash.week !== null) brief.act("survival", "Test which working capital releases move the Week " + cash.week + " shortfall.");
  }
  for (const row of breaches) brief.covenant(row);
  if (breaches.length) brief.act("debt", "Test the terms that would cure " + (breaches.length === 1 ? "this breach." : "these breaches."));
  citePillars(brief, facts, [...distressed, ...watch]);
  for (const key of [...distressed, ...watch]) brief.act(...lever[key]);
  if (capital) {
    brief.act("capital", "Compare exit proceeds with the cost of continuing each project.");
    for (const row of facts.portfolio.projects.filter(item => item.verdict === "exit")) brief.project(row.id);
  }
  if (!urgent.length && !watch.length) {
    citePillars(brief, facts, pillarsAt(facts, "healthy"));
    brief.act("survival", "Stress the forecast to see how much headroom remains.");
  }
  if (unknown.length || !cash) brief.act("data", "Add the missing records to complete this assessment.");
  return brief.render();
}

/** State what the record shows when a question assumes the opposite direction. */
function premiseLine(metric: TrendMetric, change: TrendChange | null | undefined, premise: Direction | null, years: string[]) {
  if (!change) return null;
  const period = " between " + years.at(-2) + " and " + years.at(-1) + ".";
  const text = describeChange(metric, change);
  if (premise && change.direction !== premise) {
    const claimed = { up: "increase", down: "decrease" }[premise];
    return "The verified figures do not show " + (premise === "up" ? "an " : "a ") + claimed + " in " + trendLabels[metric].toLowerCase().replace("ebitda", "EBITDA").replace("dscr", "DSCR")
      + ". " + text + period;
  }
  return text + period;
}

const latestChange = (trends: TrendAnalysis, metric: TrendMetric) => trends.years.at(-1)?.changes?.[metric] ?? null;
function singleYear(trends: TrendAnalysis) {
  const last = trends.years.at(-1);
  if (!last) return "No full verified year is on file, so a year-over-year change cannot be confirmed.";
  return last.changes ? null : trends.years.length > 1
    ? "The year before " + last.label + " is not on file, so a year-over-year change cannot be confirmed."
    : "Only " + last.label + " is on file, so a year-over-year change cannot be confirmed.";
}

function profitability(facts: BriefFacts, trends: TrendAnalysis, premise: "loss" | Direction | null) {
  const brief = createBrief(facts);
  const { statement } = facts.data;
  const { netMarginPct: margin, freeCashFlow: fcf, grossMarginPct } = facts.scorecard.ratios;
  const drivers = profitDrivers(statement);
  const labels = trends.years.map(row => row.label);
  const negativeCash = fcf !== null && fcf < 0;
  const cashText = fcf === null ? "" : "free cash flow is " + cr(fcf);
  if (!drivers) {
    if (fcf === null) return missing;
    brief.lead = "The income statement is not verified, so I can’t confirm a profit or loss. " + cashText.replace(/^f/, "F") + ".";
  } else if (Number(statement.netIncome) > 0) {
    const verdict = "Your company reports a positive net margin of " + pct(margin) + ", not a net loss";
    const plainVerdict = "Net margin is " + pct(margin) + " on net income of " + cr(statement.netIncome);
    brief.lead = premise === "loss" ? verdict + (negativeCash ? "—however, " + cashText + ", so the business spends more cash than it generates."
      : cashText ? ", and " + cashText + "." : ".") : plainVerdict + (negativeCash ? ", while " + cashText + "." : ".");
  } else {
    brief.lead = Number(statement.netIncome) === 0 ? "Net income is exactly zero, so the company breaks even" + (cashText ? " and " + cashText + "." : ".")
      : "Your company reports a net loss of " + cr(statement.netIncome!.replace("-", "")) + (margin === null ? "" : ", a net margin of " + pct(margin)) + (cashText ? ", and " + cashText + "." : ".");
  }
  if (premise === "up" || premise === "down") {
    const line = premiseLine("netMarginPct", latestChange(trends, "netMarginPct"), premise, labels) ?? singleYear(trends);
    if (line) brief.lead = line + " " + brief.lead;
  }
  if (drivers) {
    brief.bullet("Operating costs take " + cr(drivers.operatingCosts) + (drivers.operatingCostPct === null ? "" : ", or " + pct(drivers.operatingCostPct) + " of revenue") + ", leaving EBITDA of " + cr(statement.ebitda) + (grossMarginPct === null ? "." : ". Gross margin is " + pct(grossMarginPct) + "."));
    brief.bullet("Interest costs " + cr(statement.interestExpense) + (drivers.interestToEbitdaPct === null ? "." : ", which absorbs " + pct(drivers.interestToEbitdaPct) + " of EBITDA.")
      + (Number(drivers.otherCharges) > 0 ? " Depreciation, tax and other items take a further " + cr(drivers.otherCharges) + "." : ""));
    brief.fields(["revenue", "ebitda", "netIncome", "interestExpense", "costOfGoodsSold"]);
  }
  if (fcf !== null) {
    brief.bullet("Operating cash flow of " + cr(statement.operatingCashFlow) + " less capital spending of " + cr(statement.capex) + " gives free cash flow of " + cr(fcf) + ".");
    brief.fields(["operatingCashFlow", "capex"]);
  }
  const moves = (["netMarginPct", "revenue", "interestExpense"] as const).flatMap(key => {
    const change = latestChange(trends, key);
    return change ? [describeChange(key, change)] : [];
  });
  if (moves.length) {
    brief.bullet(labels.slice(-2).join(" to ") + ": " + moves.join(". ") + ".");
    brief.trend(["netMarginPct", "revenue", "interestExpense"], labels.slice(-2));
    brief.act("trends", "See how margins moved across " + plural(labels.length, "verified year") + ".");
  }
  if (weakProjects(facts.portfolio.projects, facts.portfolio.companyWaccPct).length) brief.act("capital", "Review projects that earn less than the cost of capital.");
  if (negativeCash) brief.act("survival", "Test how collections and inventory affect cash.");
  if (drivers?.interestToEbitdaPct != null && facts.data.loans.length) brief.act("debt", "Test how a lower rate changes debt service.");
  return brief.render();
}

function lenderLine(facts: BriefFacts) {
  const [top] = rankLoanPressure(facts.data.loans);
  const loan = facts.data.loans.find(row => row.id === top?.loanId);
  return top && loan ? { top, loan } : null;
}

function debt(facts: BriefFacts, trends: TrendAnalysis, premise: Direction | null) {
  const brief = createBrief(facts);
  const { statement, loans, debtPosition } = facts.data;
  const { ratios, indicators } = facts.scorecard;
  if (statement.totalDebt === null && !loans.length) return missing;
  const labels = trends.years.map(row => row.label);
  const change = latestChange(trends, "totalDebt");
  const level = "Total debt is " + cr(facts.simulated ? facts.service.totalDebt : debtPosition.governingDebt) + (facts.simulated ? " in the current scenario." : ".");
  brief.lead = change ? premiseLine("totalDebt", change, premise, labels)! : singleYear(trends) + " " + level;
  if (change) {
    const support = ["revenue", "interestExpense", "freeCashFlow"].flatMap(key => {
      const item = latestChange(trends, key as TrendMetric);
      return item ? [describeChange(key as TrendMetric, item)] : [];
    });
    if (support.length) brief.bullet("Over the same year: " + support.join(". ") + ".");
    if (trends.span && labels.length > 2 && trends.span.totalDebt) brief.bullet(labels[0] + " to " + labels.at(-1) + ": " + describeChange("totalDebt", trends.span.totalDebt) + ".");
    brief.trend(["totalDebt", "revenue", "interestExpense", "freeCashFlow"], labels);
    brief.act("trends", "Compare debt growth with revenue growth.");
  }
  if (ratios.freeCashFlow !== null && ratios.freeCashFlow < 0) {
    brief.bullet("Free cash flow is " + cr(ratios.freeCashFlow) + ". Capital spending of " + cr(statement.capex) + " exceeds operating cash flow of " + cr(statement.operatingCashFlow) + ", and that gap needs outside funding.");
    brief.fields(["operatingCashFlow", "capex"]);
  }
  const gearing = [ratios.debtToEquity !== null && "Debt to equity is " + multiple(ratios.debtToEquity) + (indicators.solvency ? " (" + indicators.solvency + ")" : ""),
    ratios.dscr !== null && "DSCR is " + multiple(ratios.dscr) + (indicators.debtServicing ? " (" + indicators.debtServicing + ")" : ""),
    statement.interestExpense !== null && "Interest expense is " + cr(statement.interestExpense)].filter(Boolean);
  if (gearing.length) brief.bullet(gearing.join(". ") + ".");
  brief.fields(["totalDebt", "totalEquity", "interestExpense"]);
  const lender = lenderLine(facts);
  if (lender) {
    brief.bullet("Scheduled repayments: " + loans.map(row => plain(row.lenderName) + " " + cr(row.monthlyRepayment)).slice(0, 6).join(", ")
      + (loans.length > 6 ? " and " + (loans.length - 6) + " more" : "") + " a month.");
    brief.loans("principalOutstanding", "monthlyRepayment");
    brief.act("debt", "Test a rate cut, a longer term or a paydown from exits.");
  } else brief.act("data", "Add a loan ledger to see debt by lender.");
  return brief.render();
}

function ratios(facts: BriefFacts) {
  const brief = createBrief(facts);
  const distressed = pillarsAt(facts, "distressed");
  const watch = pillarsAt(facts, "watch");
  const healthy = pillarsAt(facts, "healthy");
  const unknown = pillarsAt(facts, null);
  if (unknown.length === 6) return missing;
  brief.lead = distressed.length + watch.length ? [distressed.length && plural(distressed.length, "pillar") + " distressed", watch.length && watch.length + " on watch"].filter(Boolean).join(" and ")
    + (facts.simulated ? " in the current scenario." : ".") : "Every measured ratio is in its healthy range.";
  for (const [status, keys] of [["Distressed", distressed], ["Watch", watch]] as const) {
    for (const key of keys) {
      const [value, target] = pillarReading(facts, key);
      brief.bullet(pillarNames[key] + " · " + status + ". " + value + ", " + target + ".");
      brief.act(...lever[key]);
    }
  }
  if (healthy.length) brief.bullet("Healthy: " + healthy.map(key => pillarReading(facts, key)[0]).join(". ") + ".");
  if (unknown.length) {
    brief.bullet("Not assessed: " + unknown.map(key => pillarNames[key]).join(", ") + ".");
    brief.act("data", "Add the records these pillars need.");
  }
  brief.act("radar", "Inspect the inputs and thresholds behind each ratio.");
  citePillars(brief, facts, [...distressed, ...watch, ...healthy]);
  return brief.render();
}

function projects(facts: BriefFacts) {
  const { projects: rows, companyWaccPct } = facts.portfolio;
  if (!rows.length) return missing;
  const brief = createBrief(facts);
  const weak = weakProjects(rows, companyWaccPct);
  brief.lead = weak.length ? weak.length + " of " + plural(rows.length, "project") + (weak.length === 1 ? " earns" : " earn") + " less than the " + pct(companyWaccPct) + " cost of capital."
    : "No project falls below the " + pct(companyWaccPct) + " cost of capital. Each has a positive or break-even NPV.";
  for (const { project, belowWacc } of weak.length ? weak : rows.map(project => ({ project, belowWacc: false }))) {
    brief.bullet(plain(project.name) + ". NPV " + cr(project.npv) + (project.irrPct === null ? ", no valid IRR for these cash flows" : ", IRR " + pct(project.irrPct) + (belowWacc ? ", below WACC" : ""))
      + ". Actual return " + pct(project.actualReturnPct) + " against a " + pct(project.expectedReturnPct) + " target. Verdict " + project.verdict + ", exit value " + cr(project.liquidationValue) + ".");
    brief.project(project.id);
  }
  const worst = exitCandidate(weak);
  if (worst) {
    brief.propose({ kind: "exit", project: worst.id }, "Review " + worst.name + " in 03 CAPITAL");
    brief.act("debt", "See how exit proceeds could reduce debt.");
  } else brief.act("capital", "Test each verdict against a different WACC.");
  return brief.render();
}

function loanPressure(facts: BriefFacts) {
  const lender = lenderLine(facts);
  if (!lender) return missing;
  const brief = createBrief(facts);
  const { top, loan } = lender;
  const { loans } = facts.data;
  const name = plain(loan.lenderName);
  brief.lead = name + " claims the most cash. Its " + cr(loan.monthlyRepayment) + " monthly repayment is " + pct(top.sharePct) + " of all scheduled debt service.";
  brief.bullet("It has " + cr(loan.principalOutstanding) + " outstanding at " + pct(loan.interestRatePct) + " and matures on " + loan.maturityDate + ". Repayments total " + cr(top.annualRepayment) + " a year.");
  brief.loan(loan, "principalOutstanding", "monthlyRepayment", "interestRatePct", "maturityDate");
  const costliest = [...loans].sort((a, b) => Number(b.interestRatePct) - Number(a.interestRatePct))[0]!;
  if (costliest.id !== loan.id && Number(costliest.interestRatePct) > Number(loan.interestRatePct)) {
    brief.bullet(plain(costliest.lenderName) + " carries the highest rate at " + pct(costliest.interestRatePct) + " on " + cr(costliest.principalOutstanding) + ".");
    brief.loan(costliest, "interestRatePct", "principalOutstanding");
  }
  const own = facts.covenants.filter(row => row.loanId === loan.id && row.status === "breach");
  if (own.length) {
    brief.bullet("In breach on this facility: " + own.map(covenantLine).join(". ") + ".");
    own.forEach(brief.covenant);
  }
  if (facts.scorecard.ratios.dscr !== null) {
    brief.bullet("Across the loan book, DSCR is " + multiple(facts.scorecard.ratios.dscr) + ".");
    brief.fields(["operatingCashFlow"]);
  }
  for (const row of loans) if (row.id !== loan.id) brief.loan(row, "monthlyRepayment");
  if (canRestructure(loans)) brief.propose({ kind: "extend", loan: loan.id, months: 24, bps: 0 }, "Test a 24-month extension for " + name + " in 04 DEBT LAB");
  brief.act("debt", "Compare all lenders by maturity, rate and repayment.");
  return brief.render();
}

const describeTerms = ({ months, bps }: { months: number; bps: number }) =>
  [months && "a " + months + "-month extension", bps && "a " + bps + " bps rate cut"].filter(Boolean).join(" and ");

function outcome(impact: Impact) {
  const { before, after } = impact;
  const pair = (label: string, a: string, b: string) => label + " " + a + " → " + b;
  return [pair("Monthly debt service", cr(before.monthlyDebtService), cr(after.monthlyDebtService)), pair("Total debt", cr(before.totalDebt), cr(after.totalDebt)),
    before.dscr !== null && after.dscr !== null && pair("DSCR", multiple(before.dscr), multiple(after.dscr)),
    impact.covenants.length > 0 && pair("Breached covenants", String(before.breachedCovenants), String(after.breachedCovenants))].filter(Boolean).join(". ") + ".";
}

function clarify(facts: BriefFacts, ask: "loan" | "terms" | "project") {
  const brief = createBrief(facts);
  if (ask === "terms") {
    brief.lead = "Tell me the change to test, such as “extend that loan by 24 months” or “cut its rate by 100 bps”.";
    brief.act("debt", "Set the rate cut and extension yourself.");
    brief.loans("maturityDate");
  } else if (ask === "loan") {
    brief.lead = facts.data.loans.length ? "Which loan do you mean? Name one lender from the ledger." : missing;
    for (const loan of facts.data.loans) brief.bullet(plain(loan.lenderName) + ", " + cr(loan.principalOutstanding) + " maturing " + loan.maturityDate + ".");
    brief.loans("principalOutstanding", "maturityDate");
  } else {
    brief.lead = "Name one project to test an exit.";
    for (const row of facts.portfolio.projects) { brief.bullet(plain(row.name) + "."); brief.project(row.id); }
  }
  return brief.render();
}

type ExtendTerms = Extract<Topic, { topic: "extend" }>;
const blocked = "Debt Lab needs a remaining term for every open loan. Confirm the reporting close and update any matured facility first.";

function extension(facts: BriefFacts, { loanId, months, bps }: Pick<ExtendTerms, "loanId" | "months" | "bps">) {
  const loan = facts.data.loans.find(row => row.id === loanId);
  if (!facts.data.loans.length || loanId && !loan) return missing;
  const brief = createBrief(facts);
  const target = loan ? plain(loan.lenderName) : "all facilities";
  brief.loans("principalOutstanding", "monthlyRepayment", "interestRatePct", "maturityDate");
  if (months > 60 || bps > 600 || !canRestructure(facts.data.loans)) {
    brief.lead = canRestructure(facts.data.loans) ? "Debt Lab tests extensions of up to 60 months and rate cuts of up to 600 bps. Choose terms within that range." : blocked;
    brief.act(canRestructure(facts.data.loans) ? "debt" : "data", canRestructure(facts.data.loans) ? "Set the terms yourself." : "Update the loan ledger.");
    return brief.render();
  }
  const impact = facts.simulate({ rateReductionBps: bps, tenureExtensionMonths: months, principalPaydownFromCash: 0, loanId });
  const row = impact.allocations.find(item => item.loanId === loanId);
  brief.lead = "Projection against the verified baseline: " + describeTerms({ months, bps }) + " for " + target
    + (row ? " takes its monthly repayment from " + cr(row.beforeMonthlyPayment) + " to " + cr(row.afterMonthlyPayment) + "." : ".");
  brief.bullet(outcome(impact));
  const cured = impact.covenants.filter(item => item.cured);
  if (impact.covenants.length) brief.bullet(cured.length ? "Cures " + cured.map(item => plain(item.loanName) + " " + covenantNames[item.metric]).join(", ") + "."
    : impact.after.breachedCovenants ? "It does not cure any current covenant breach on its own." : null);
  if (months) brief.bullet("Principal is unchanged and interest accrues over the longer term. The lender must agree to the new terms.");
  brief.fields(["operatingCashFlow", "interestExpense"]);
  facts.covenants.forEach(brief.covenant);
  brief.propose({ kind: "extend", ...(loanId && { loan: loanId }), months, bps }, "Apply these terms in 04 DEBT LAB");
  if (weakProjects(facts.portfolio.projects, facts.portfolio.companyWaccPct).length) brief.act("capital", "Compare this with selling an underperforming project.");
  return brief.render();
}

/** Proceeds from this project alone. Exits already selected elsewhere stay out of the comparison. */
function exitImpact(facts: BriefFacts, projectId: string) {
  const project = facts.data.projects.find(row => row.id === projectId);
  const evaluated = facts.portfolio.projects.find(row => row.id === projectId);
  if (!project || !evaluated) return null;
  const { freedCashFromExits: proceeds } = evaluatePortfolio([{ ...project, decision: "exit" }], facts.portfolio.companyWaccPct);
  const usable = facts.data.loans.length > 0 && canRestructure(facts.data.loans);
  return { evaluated, proceeds, impact: usable ? facts.simulate({ ...unchanged, principalPaydownFromCash: proceeds }) : null };
}

function sale(facts: BriefFacts, projectId: string) {
  const result = exitImpact(facts, projectId);
  if (!result) return missing;
  const brief = createBrief(facts);
  const { evaluated, proceeds, impact } = result;
  const name = plain(evaluated.name);
  brief.lead = "Projection against the verified baseline: exiting " + name + " releases " + cr(proceeds) + ". Its NPV is " + cr(evaluated.npv) + " and the engine verdict is " + evaluated.verdict + ".";
  if (impact) {
    brief.bullet("With the proceeds applied to the highest-rate debt first: " + outcome(impact));
    brief.loans("principalOutstanding", "monthlyRepayment", "interestRatePct");
  } else if (facts.data.loans.length) brief.bullet(blocked);
  if (evaluated.verdict !== "exit") brief.bullet("The engine does not recommend this exit. Strategic importance is " + evaluated.strategicImportance + "/10.");
  brief.project(projectId);
  brief.propose({ kind: "exit", project: projectId }, "Review this exit in 03 CAPITAL");
  if (impact) brief.act("debt", "Apply the freed cash once the exit is selected.");
  return brief.render();
}

function comparison(facts: BriefFacts, { projectId, extend }: Extract<Topic, { topic: "compare" }>) {
  const result = exitImpact(facts, projectId);
  if (!result) return missing;
  if (!result.impact || !extend || extend.months > 60 || extend.bps > 600) return sale(facts, projectId);
  const brief = createBrief(facts);
  const { evaluated, proceeds, impact } = result;
  const loan = facts.data.loans.find(row => row.id === extend.loanId);
  const other = facts.simulate({ rateReductionBps: extend.bps, tenureExtensionMonths: extend.months, principalPaydownFromCash: 0, loanId: extend.loanId });
  const terms = describeTerms(extend) + " for " + (loan ? plain(loan.lenderName) : "all facilities");
  const name = plain(evaluated.name);
  const won = compareOutcomes(other.after, impact.after);
  const winner = (key: keyof typeof won) => won[key] === "first" ? "the new terms" : won[key] === "second" ? "the sale" : null;
  const service = winner("monthlyDebtService");
  brief.lead = service ? "Against the verified baseline, " + service + " " + (service === "the sale" ? "lowers" : "lower") + " monthly debt service further. "
    + (winner("totalDebt") === "the sale" ? "Only the sale reduces what the company owes." : "")
    : "Both options leave the same monthly debt service.";
  brief.bullet("New terms, " + terms + ": " + outcome(other));
  brief.bullet("Exit " + name + " and apply " + cr(proceeds) + " to debt: " + outcome(impact));
  for (const [key, label] of [["dscr", "DSCR"], ["breachedCovenants", "covenant breaches"]] as const) {
    const ahead = winner(key);
    if (ahead) brief.bullet(ahead.replace(/^t/, "T") + (ahead === "the sale" ? " leaves" : " leave") + (key === "dscr" ? " a higher " : " fewer ") + label + ".");
  }
  brief.bullet("The exit gives up a project with an NPV of " + cr(evaluated.npv) + " and a verdict of " + evaluated.verdict + ".");
  brief.loans("principalOutstanding", "monthlyRepayment", "interestRatePct", "maturityDate");
  brief.fields(["operatingCashFlow"]);
  facts.covenants.forEach(brief.covenant);
  brief.project(projectId);
  brief.propose({ kind: "extend", ...(extend.loanId && { loan: extend.loanId }), months: extend.months, bps: extend.bps }, "Apply the new terms in 04 DEBT LAB");
  brief.propose({ kind: "exit", project: projectId }, "Review the exit in 03 CAPITAL");
  return brief.render();
}

function performance(facts: BriefFacts, all: TrendAnalysis, { metrics, year, premise }: Extract<Topic, { topic: "trend" }>) {
  // A question about an earlier year is answered as of that close.
  const trends = year ? analyzeTrends(facts.data.history.slice(0, facts.data.history.findIndex(row => row.label === year) + 1)) : all;
  const last = trends.years.at(-1);
  if (!last || year && last.label !== year) return missing;
  const brief = createBrief(facts);
  const chosen = metrics.length ? metrics : tableMetrics;
  const labels = trends.years.map(row => row.label);
  const known = chosen.filter(key => last.values[key] !== null);
  if (!known.length) return missing;
  const single = singleYear(trends);
  const level = (key: TrendMetric) => trendLabels[key] + " was " + trendValue(key, last.values[key]) + " in " + last.label + ".";
  if (single) {
    // An earlier year can be the first on file while later ones exist.
    brief.lead = year ? level(known[0]!) + " No adjacent earlier year is on file to compare it with." : single;
    for (const key of year ? known.slice(1) : known) brief.bullet(level(key));
    brief.trend(known, [last.label]);
    brief.act("data", "Confirm an earlier year to compare performance.");
    return brief.render();
  }
  const [main] = known;
  const grades = trends.years.filter(row => row.distressGrade);
  brief.lead = metrics.length ? (year && !premise ? level(main!) + " " : "") + (premiseLine(main!, last.changes![main!], premise, labels) ?? (year && !premise ? "" : level(main!)))
    : "Across " + labels[0] + " to " + last.label + ", " + (["revenue", "netMarginPct", "totalDebt"] as const).flatMap(key => trends.span?.[key] ? [describeChange(key, trends.span[key])] : [])
      .map((text, i) => i ? text : text.replace(/^R/, "r")).join(". ") + ".";
  for (const key of known) {
    const values = trends.years.filter(row => row.values[key] !== null).map(row => row.label + " " + trendValue(key, row.values[key]));
    brief.bullet(trendLabels[key] + " · " + values.join(" → ") + ".");
  }
  if (!metrics.length && grades.length > 1) brief.bullet("Distress grade · " + grades.map(row => row.label + " " + row.distressGrade).join(" → ") + ".");
  const patterns = metrics.length ? trends.patterns.filter(row => row.metrics.some(key => metrics.includes(key))) : trends.patterns;
  for (const pattern of patterns) {
    brief.bullet(patternTitle(pattern) + (pattern.intervals > 1 ? " · " + pattern.intervals + " years running" : "") + ". " + patternEvidence(pattern, last));
    brief.act(pattern.targetModule, "Test a response in " + open[pattern.targetModule] + ".");
  }
  if (known.includes("dscr") || !metrics.length) for (const note of trendNotes(trends).slice(0, 1)) brief.bullet(note);
  brief.trend([...new Set([...known, ...patterns.flatMap(row => row.metrics)])], labels);
  brief.act("trends", "Open the full comparison and charts.");
  return brief.render();
}

export function subjectsOf({ data, portfolio }: BriefFacts): Subjects {
  return {
    company: data.company.name,
    loans: data.loans.map(row => ({ id: row.id, name: row.lenderName })),
    projects: data.projects.map(row => ({ id: row.id, name: row.name })),
    years: data.history.map(row => row.label),
    topLoanId: rankLoanPressure(data.loans)[0]?.loanId ?? null,
    weakestProjectId: exitCandidate(weakProjects(portfolio.projects, portfolio.companyWaccPct))?.id ?? null,
  };
}

function compose(facts: BriefFacts, request: Topic) {
  const trends = analyzeTrends(facts.data.history);
  switch (request.topic) {
    case "risk": return risk(facts, trends);
    case "profitability": return profitability(facts, trends, request.premise);
    case "debt": return debt(facts, trends, request.premise);
    case "ratios": return ratios(facts);
    case "projects": return projects(facts);
    case "loan_pressure": return loanPressure(facts);
    case "extend": return extension(facts, request);
    case "exit": return sale(facts, request.projectId);
    case "compare": return comparison(facts, request);
    case "trend": return performance(facts, trends, request);
  }
}

/**
 * Answer a broad or follow-up question from verified records and engine results.
 * Returns the question for the figure lookup when it asks for one specific value.
 */
export function briefAnswer(facts: BriefFacts, question: string, earlier: readonly string[] = []): { answer: string } | { question: string } {
  const resolution: Resolution = resolveQuestion(question, earlier, subjectsOf(facts));
  switch (resolution.status) {
    case "answer": return { answer: compose(facts, resolution.request) };
    case "clarify": return { answer: clarify(facts, resolution.ask) };
    case "unknown": return { answer: missing };
    case "none": return { question: resolution.question };
  }
}
