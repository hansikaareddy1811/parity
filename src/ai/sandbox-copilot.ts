import { evaluatePortfolio } from "@/engine/capital";
import { simulateSurvival } from "@/engine/survival";
import { covenantMultiple, money, multiple, pct } from "@/lib/format";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "@/sandbox/presets";
import { presetIds, type CompanyWorkspaceDTO, type ComputedSandboxState } from "@/sandbox/types";

export const sandboxPrompts = [
  "Why is this company graded distressed?",
  "Which projects should we exit first and how much cash does it free?",
  "How do we push Day Zero past Week 13?",
  "Which bank covenants are breached right now?",
  "Summarize the current turnaround impact.",
];

const metricNames = {
  DSCR: "DSCR", DEBT_TO_EQUITY: "debt to equity",
  CURRENT_RATIO: "current ratio", INTEREST_COVERAGE: "interest coverage",
};

const cr = (value: number | string) => money(value) + " Cr";
const cite = (answer: string, source: string) => answer + "\n[Source: " + source + "]";
const runway = (week: number | null) => week === null
  ? "Cash stays nonnegative through Week 13."
  : "Cash first turns negative in Week " + week + ".";

function dscr(debt: ComputedSandboxState["debt"], side: "before" | "after" = "after") {
  const covenant = debt.covenants.find(row => row.metric === "DSCR");
  return covenant ? covenantMultiple(debt[side].dscr, covenant.threshold,
    covenant[`${side}Status`] === "breach" ? covenant.operator : undefined) : multiple(debt[side].dscr);
}

function diagnosis({ scorecard, base, debt }: ComputedSandboxState) {
  const { ratios, indicators, distressGrade } = scorecard;
  const values = {
    liquidity: "Current ratio " + multiple(ratios.currentRatio),
    solvency: "Debt to equity " + multiple(ratios.debtToEquity),
    profitability: "Net margin " + pct(ratios.netMarginPct),
    efficiency: "Asset turnover " + multiple(ratios.assetTurnover),
    cashFlow: "Free cash flow " + (ratios.freeCashFlow === null ? "unavailable" : cr(ratios.freeCashFlow)),
    debtServicing: "DSCR " + dscr(debt) + ", interest coverage " + multiple(debt.after.interestCoverage),
  };
  const issues = (Object.keys(values) as (keyof typeof values)[])
    .filter(key => indicators[key] !== "healthy")
    .map(key => values[key] + " (" + indicators[key] + ")");
  const details = issues.length ? "The following indicators weigh on the grade.\n" + issues.join("\n")
    : "All six health indicators are healthy.";
  const baseline = base.scorecard.distressGrade;
  return cite("The scenario is grade " + distressGrade + (baseline === distressGrade
    ? ", unchanged from baseline. " : " against a baseline of " + baseline + ". ") + details,
    "01 Radar · " + base.periodLabel + " · Financial Ratio Ledger");
}

function exits(workspace: CompanyWorkspaceDTO, { portfolio, debt }: ComputedSandboxState) {
  const recommended = portfolio.projects.filter(project => project.verdict === "exit")
    .sort((a, b) => a.npv - b.npv);
  const ids = new Set(recommended.map(project => project.id));
  const potential = evaluatePortfolio(workspace.projects.filter(project => ids.has(project.id))
    .map(project => ({ ...project, decision: "exit" as const })), portfolio.companyWaccPct);
  const list = recommended.map(project => project.name + " · NPV " + cr(project.npv) +
    " · proceeds " + cr(project.liquidationValue) + (project.decision === "exit" ? " (selected)" : ""));
  const recommendation = list.length ? "The recommended exits could release " +
    cr(potential.freedCashFromExits) + ". Start with the lowest NPV.\n" + list.join("\n")
    : "No projects currently have an exit verdict.";
  return cite(recommendation + "\nYour selected exits free " + cr(portfolio.freedCashFromExits) +
    ", with " + cr(debt.appliedPaydown) + " applied to debt.",
    "03 Capital · Project Performance Ledger · 04 Debt Lab · Paydown");
}

function liquidity(workspace: CompanyWorkspaceDTO, { survival, base }: ComputedSandboxState) {
  const { adjustedDayZeroWeek: week, adjustedEndingCash, workingCapitalUnlocked } = survival;
  const cash = runway(week) + " Your controls release " + cr(workingCapitalUnlocked) +
    " and leave " + cr(adjustedEndingCash) + " at Week 13.";
  const source = "02 Survival · 13-week cash ledger";
  if (week === null) return cite(cash, source);

  const id = presetIds.find(id => SANDBOX_PRESETS[id].company.id === workspace.company.id);
  if (!id) return cite(cash, source);
  const controls = SOLVED_OVERLAYS[id].survivalControls;
  const forecast = simulateSurvival(base.survival, controls);
  const settings = [
    controls.arTightenDays && "collect " + controls.arTightenDays + " days earlier",
    controls.inventoryCutDays && "trim inventory by " + controls.inventoryCutDays + " days",
    controls.apStretchDays && "extend payables by " + controls.apStretchDays + " days",
  ].filter(Boolean).join(", ");
  return cite(cash + "\nIn Survival, " + settings + ". With a " + pct(controls.revenueDropPct) +
    " revenue drop and " + controls.arDelayDays + " days of extra collection delay, " +
    "that projection ends Week 13 at " + cr(forecast.adjustedEndingCash) + ".", source + " · Rescue preset");
}

function covenants({ debt }: ComputedSandboxState) {
  const { after, before } = debt;
  const breaches = debt.covenants.filter(row => row.afterStatus === "breach").map(row =>
    row.loanName + " · " + metricNames[row.metric] + " " + covenantMultiple(row.afterValue, row.threshold, row.operator) +
    " vs " + (row.operator === "GTE" ? "minimum " : "maximum ") + covenantMultiple(row.threshold) + ".");
  return cite(breaches.length
    ? "Open breaches in this scenario (" + after.breachedCovenants + ")\n" + breaches.join("\n")
    : "No covenants are breached in this scenario. The baseline had " + before.breachedCovenants + " breaches.",
    "04 Debt Lab · Covenant Breach Monitor · After");
}

function impact({ debt, survival, portfolio, isSolved }: ComputedSandboxState) {
  const { before, after } = debt;
  return [
    cite((isSolved ? "All three rescue objectives are complete. " : "") + runway(survival.adjustedDayZeroWeek) +
      " Week 13 ends at " + cr(survival.adjustedEndingCash) + ".", "02 Survival · Adjusted cash"),
    cite("Selected exits release " + cr(portfolio.freedCashFromExits) + ".", "03 Capital · Project decisions"),
    cite("Baseline → scenario\nDebt " + cr(before.totalDebt) + " → " + cr(after.totalDebt) +
      "\nMonthly service " + cr(before.monthlyDebtService) + " → " + cr(after.monthlyDebtService) +
      "\nDSCR " + dscr(debt, "before") + " → " + dscr(debt) +
      "\nOpen breaches " + before.breachedCovenants + " → " + after.breachedCovenants,
      "04 Debt Lab · Before and after"),
  ].join("\n\n");
}

// Demo questions select a local answer. Neither the text nor a previous answer supplies any figures.
export function sandboxCopilot(question: string, workspace: CompanyWorkspaceDTO, computed: ComputedSandboxState) {
  const input = question.trim().toLowerCase();
  if (/\b(turnaround|impact|summary|summari[sz]e|rescue|progress)\b/.test(input)) return impact(computed);
  if (/\b(covenants?|breach(?:es|ed)?|cured?)\b/.test(input)) return covenants(computed);
  if (/\b(projects?|exits?|liquidat(?:e|ion)|npv)\b/.test(input)) return exits(workspace, computed);
  if (/\b(day zero|runway|run out of cash|working capital|surviv\w*|week 13|cash unlock)\b/.test(input)) {
    return liquidity(workspace, computed);
  }
  if (/\b(net margin|profitability|current ratio|interest coverage|debt to equity|asset turnover)\b/.test(input)) {
    const r = computed.scorecard.ratios;
    return cite("Current ratio " + multiple(r.currentRatio) + ". Net margin " + pct(r.netMarginPct) +
      ". Asset turnover " + multiple(r.assetTurnover) + ". Debt to equity " + multiple(r.debtToEquity) +
      ". Interest coverage " + multiple(r.interestCoverage) + ".", "01 Radar · Financial Ratio Ledger");
  }
  if (/\b(grad(?:e|ed|ing)|distress(?:ed)?|health|ratios?)\b/.test(input)) {
    return diagnosis(computed);
  }
  if (/\b(dscr|total debt|debt service|monthly payments?|outstanding debt)\b/.test(input)) {
    const { after } = computed.debt;
    return cite("Total debt is " + cr(after.totalDebt) + ". Monthly service is " + cr(after.monthlyDebtService) +
      " and DSCR is " + dscr(computed.debt) + ".", "04 Debt Lab · Scenario totals");
  }
  return cite("That figure is not in your verified financial profile. Ask about the grade, cash runway, project exits, debt or covenants.",
    workspace.company.name + " · Sandbox profile");
}
