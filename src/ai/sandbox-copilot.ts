import { evaluatePortfolio } from "@/engine/capital";
import { simulateSurvival } from "@/engine/survival";
import { covenantMultiple, money, multiple, pct } from "@/lib/format";
import { refinanceSandbox } from "@/sandbox/compute";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "@/sandbox/presets";
import { historyFor } from "@/sandbox/history";
import { presetIds, type CompanyWorkspaceDTO, type ComputedSandboxState } from "@/sandbox/types";
import { briefAnswer, missing, type BriefFacts } from "./copilot-brief";

export const sandboxPrompts = [
  "Why is this company graded distressed?",
  "Which projects should we exit first and how much cash does it free?",
  "How do we push Day Zero past Week 13?",
  "Which bank covenants are breached right now?",
  "Summarize the current turnaround impact.",
];

export const executivePrompts = [
  "What are my biggest financial risks?",
  "Why is my company making losses?",
  "Why is my debt increasing?",
  "Which financial ratios are concerning?",
  "Which projects are generating poor returns?",
  "How has our performance changed over the last 3 years?",
];

const metricNames = {
  DSCR: "DSCR", DEBT_TO_EQUITY: "debt to equity",
  CURRENT_RATIO: "current ratio", INTEREST_COVERAGE: "interest coverage",
};

const cr = (value: number | string) => money(value) + " Cr";
const cite = (answer: string, source: string) => answer + "\n[Source: " + source + "]";
const runway = ({ adjustedDayZeroWeek: week, adjustedWeeks }: ComputedSandboxState["survival"]) => week === null
  ? "Cash stays nonnegative through Week " + adjustedWeeks.length + "."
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

function liquidity(workspace: CompanyWorkspaceDTO, { survival, profile }: ComputedSandboxState) {
  const { adjustedDayZeroWeek: week, adjustedEndingCash, workingCapitalUnlocked } = survival;
  const weeks = survival.adjustedWeeks.length;
  const cash = runway(survival) + " Your controls release " + cr(workingCapitalUnlocked) +
    " and leave " + cr(adjustedEndingCash) + " at Week " + weeks + ".";
  const source = "02 Survival · " + weeks + "-week cash ledger";
  if (week === null) return cite(cash, source);

  const id = presetIds.find(id => SANDBOX_PRESETS[id].company.id === workspace.company.id);
  if (!id) return cite(cash, source);
  const controls = SOLVED_OVERLAYS[id].survivalControls;
  const forecast = simulateSurvival(profile, controls);
  const settings = [
    controls.arTightenDays && "collect " + controls.arTightenDays + " days earlier",
    controls.inventoryCutDays && "trim inventory by " + controls.inventoryCutDays + " days",
    controls.apStretchDays && "extend payables by " + controls.apStretchDays + " days",
  ].filter(Boolean).join(", ");
  return cite(cash + "\nIn Survival, " + settings + ". With a " + pct(controls.revenueDropPct) +
    " revenue drop and " + controls.arDelayDays + " days of extra collection delay, " +
    "that projection ends Week " + weeks + " at " + cr(forecast.adjustedEndingCash) + ".", source + " · Rescue preset");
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
    cite((isSolved ? "All three rescue objectives are complete. " : "") + runway(survival) +
      " Week " + survival.adjustedWeeks.length + " ends at " + cr(survival.adjustedEndingCash) + ".", "02 Survival · Adjusted cash"),
    cite("Selected exits release " + cr(portfolio.freedCashFromExits) + ".", "03 Capital · Project decisions"),
    cite("Baseline → scenario\nDebt " + cr(before.totalDebt) + " → " + cr(after.totalDebt) +
      "\nMonthly service " + cr(before.monthlyDebtService) + " → " + cr(after.monthlyDebtService) +
      "\nDSCR " + dscr(debt, "before") + " → " + dscr(debt) +
      "\nOpen breaches " + before.breachedCovenants + " → " + after.breachedCovenants,
      "04 Debt Lab · Before and after"),
  ].join("\n\n");
}

function sandboxFacts(workspace: CompanyWorkspaceDTO, computed: ComputedSandboxState): BriefFacts {
  const { base, overlay, survival, profile, debt, portfolio, scorecard, flags } = computed;
  const { survivalControls, debtControls } = overlay;
  const decided = Object.values(overlay.projectDecisions).length > 0;
  return {
    data: { ...base, sources: {}, history: historyFor(workspace.company.id, base.periodLabel) },
    scorecard, portfolio, flags, service: debt.after,
    simulated: decided || Object.values(survivalControls).some(Boolean) || debtControls.applyFreedCash
      || debtControls.rateReductionBps > 0 || debtControls.tenureExtensionMonths > 0
      || Object.keys(debtControls.facilities ?? {}).length > 0,
    covenants: debt.covenants.map(row => ({
      loanId: row.loanId, loanName: row.loanName, metric: row.metric, operator: row.operator, threshold: row.threshold,
      value: row.afterValue, status: row.afterStatus, unavailable: row.afterReason === "unavailable",
    })),
    cash: {
      id: base.survival.id, week: survival.adjustedDayZeroWeek, weeks: survival.adjustedWeeks.length, opening: profile.startingCash, closing: survival.adjustedEndingCash,
    },
    // Match Debt Lab in the demo, including its disclosed refinancing assumption.
    simulate: terms => refinanceSandbox({ workspace, base }, terms).debt,
  };
}

// Demo questions select a local answer. Neither the text nor a previous answer supplies any figures.
export function sandboxCopilot(question: string, workspace: CompanyWorkspaceDTO, computed: ComputedSandboxState, earlier: readonly string[] = []) {
  const routed = briefAnswer(sandboxFacts(workspace, computed), question, earlier);
  const unavailable = cite("That figure is not in your verified financial profile. Ask about the grade, cash runway, project exits, debt or covenants.",
    workspace.company.name + " · Sandbox profile");
  if ("answer" in routed) return routed.answer === missing ? unavailable : routed.answer;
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
  return unavailable;
}
