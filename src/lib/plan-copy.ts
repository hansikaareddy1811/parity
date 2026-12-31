import type { ActionId, ActionOwner, PlannedAction } from "@/engine/action-plan";
import type { ForecastSource } from "@/engine/forecast";
import type { ComparisonKey, ScenarioOutcome } from "@/engine/restructuring";
import type { Risk } from "@/engine/risks";
import type { CashAllocation, CashEntryKey, Direction, TurnaroundOutcome } from "@/engine/turnaround-plan";
import type { MoneyDTO } from "@/engine/utils";
import { metricNames } from "./covenants";
import { covenantMultiple, money, multiple, pct } from "./format";

const cr = (value: MoneyDTO | null) => money(value) + " Cr";
const plural = (count: number, word: string) => count + " " + word + (count === 1 ? "" : "s");
const list = new Intl.ListFormat("en-GB");

export const sourceNames: Record<ForecastSource, string> = {
  contractual: "Contractual", historical: "Historical Avg", user: "User Approved",
};
export const sourceNotes: Record<ForecastSource, string> = {
  contractual: "Repayments due under the verified loan ledger",
  historical: "One average week of the verified income statement",
  user: "Entered or confirmed by management",
};

export const moduleNames = { radar: "01 RADAR", survival: "02 SURVIVAL", capital: "03 CAPITAL", debt: "04 DEBT LAB" } as const;

/** Every source and use of the single cash pool, in the order it is counted. */
export const entryNames: Record<CashEntryKey, string> = {
  opening: "Verified closing cash", exits: "Project exit proceeds", exitCosts: "Exit costs", workingCapital: "Working capital released",
  prepayments: "Loan prepayments", fees: "Restructuring fees", projects: "Capex for continuing projects",
  investments: "Approved new projects", waiting: "Budgeted projects waiting for cash",
};

/** What went wrong with the pool, and by how much. Null when the plan fits. */
export function conflictText({ status, shortfall, closing, reserve, capitalClaims, debtClaims }: CashAllocation) {
  if (status !== "overdrawn" && status !== "below_reserve") return null;
  const claims = `Debt Lab uses ${cr(debtClaims)} and Capital uses ${cr(capitalClaims)} of the same cash. `;
  return status === "overdrawn"
    ? claims + `That leaves the pool at ${cr(closing)}` + (Number(reserve) > 0 ? ` against a reserve of ${cr(reserve)}.` : ".")
    : claims + `That leaves ${cr(closing)}, which is ${cr(shortfall)} below the ${cr(reserve)} reserve.`;
}

export const shortfallText = (week: number | null | undefined, horizon: number) =>
  week === undefined ? "—" : week === null ? "Beyond " + horizon + " weeks" : "Week " + week;

/** The baseline and combined results, one row for each measure. */
export function outcomeRows(baseline: TurnaroundOutcome, combined: TurnaroundOutcome, changes: Record<keyof TurnaroundOutcome, Direction | null>, horizon: number) {
  const rows: [keyof TurnaroundOutcome, string, (state: TurnaroundOutcome) => string][] = [
    ["grade", "Distress grade", state => state.grade ?? "—"],
    ["shortfallWeek", "First cash shortfall", state => shortfallText(state.shortfallWeek, horizon)],
    ["closingCash", "Week " + horizon + " closing cash", state => state.closingCash === null ? "—" : cr(state.closingCash)],
    ["totalDebt", "Total debt", state => state.totalDebt === null ? "—" : cr(state.totalDebt)],
    ["monthlyDebtService", "Monthly debt service", state => state.monthlyDebtService === null ? "—" : cr(state.monthlyDebtService)],
    ["dscr", "DSCR", state => multiple(state.dscr)],
    ["breachedCovenants", "Breached covenants", state => state.breachedCovenants === null ? "Not assessed" : String(state.breachedCovenants)],
    ["portfolioNpv", "Portfolio NPV", state => state.portfolioNpv === null ? "—" : cr(state.portfolioNpv)],
  ];
  return rows.map(([key, label, read]) => ({ key, label, before: read(baseline), after: read(combined), change: changes[key] }));
}
export const changeNames: Record<Direction, string> = { better: "Better", worse: "Worse", same: "No change" };
export const changeTone = { better: "good", worse: "bad", same: undefined } as const;

export const strategyNames: Record<ComparisonKey, string> = {
  baseline: "Current baseline", rate: "Rate cut", tenure: "Tenure extension", combined: "Combined plan",
};

/** Why one option is put forward to lenders. The order of tests matches the engine. */
export function strategyReason(row: ScenarioOutcome, assessed: boolean) {
  const cost = Number(row.extraCost);
  return [
    !assessed ? "Covenants are not assessed" : row.breachedCovenants ? plural(row.breachedCovenants, "covenant") + " would still be in breach" : "No assessed covenant would be in breach",
    row.dscr === null ? "" : "DSCR is " + multiple(row.dscr),
    "Payments are " + cr(row.monthlyDebtService) + " a month",
    cost === 0 ? "Lifetime cost is unchanged" : "Lifetime interest and fees " + (cost > 0 ? "rise" : "fall") + " by " + cr(Math.abs(cost)),
  ].filter(Boolean).join(". ") + ".";
}

/** A ranked risk in three parts: the headline, the verified evidence and the root cause. */
export function describeRisk(risk: Risk): { title: string; evidence: string; cause: string } {
  switch (risk.id) {
    case "cash-shortfall": return {
      title: "Cash runs out in Week " + risk.week,
      evidence: `The lowest balance is ${cr(risk.lowest)}. The period brings in ${cr(risk.receipts)} and pays out ${cr(risk.operating)} in operations and ${cr(risk.debtService)} in debt service.`,
      cause: risk.cause === "operations" ? "Operating outflows are higher than receipts before any debt is paid."
        : "Operations generate cash, but less than debt service requires.",
    };
    case "covenant-breach": return {
      title: `${risk.breached} of ${plural(risk.assessed, "covenant")} in breach`,
      evidence: `${risk.loanName} requires ${metricNames[risk.metric]} ${risk.operator === "GTE" ? "of at least" : "of at most"} ${covenantMultiple(risk.threshold)}. The verified figure is ${risk.value === null ? "unavailable" : covenantMultiple(risk.value, risk.threshold, risk.operator)}.`,
      cause: {
        DSCR: "Cash available for debt service is too low for current repayments.",
        DEBT_TO_EQUITY: "Debt is too high for the equity that supports it.",
        CURRENT_RATIO: "Obligations due within a year are too high for current assets.",
        INTEREST_COVERAGE: "Operating profit does not cover interest by the required margin.",
      }[risk.cause],
    };
    case "debt-service": return {
      title: "Cash does not comfortably cover repayments",
      evidence: `Repayments total ${cr(risk.annualService)} a year.`
        + (risk.dscr === null ? "" : ` DSCR is ${multiple(risk.dscr)}.`)
        + (risk.interestCoverage === null ? "" : ` Interest coverage is ${multiple(risk.interestCoverage)}.`)
        + (risk.lenderName && risk.sharePct !== null ? ` ${risk.lenderName} takes ${pct(risk.sharePct)} of the total.` : ""),
      cause: risk.cause === "interest" ? "Interest alone absorbs most of operating profit." : "Principal repayments are too fast for the cash the business generates.",
    };
    case "maturity": return {
      title: cr(risk.principal) + " matures within " + plural(risk.months, "month"),
      evidence: list.format(risk.lenders) + (risk.lenders.length === 1 ? " is" : " are") + " due for full repayment within a year.",
      cause: "The balance falls due before operating cash can repay it, so it needs refinancing.",
    };
    case "cash-flow": return {
      title: "The business consumes cash",
      evidence: `Free cash flow is ${cr(risk.freeCashFlow)}, from operating cash flow of ${cr(risk.operatingCashFlow)} and capital spending of ${cr(risk.capex as MoneyDTO)}.`,
      cause: risk.cause === "operations" ? "Day-to-day operations use more cash than they collect." : "Capital spending is higher than the cash that operations generate.",
    };
    case "liquidity": return {
      title: "Short-term obligations are not well covered",
      evidence: `The current ratio is ${multiple(risk.currentRatio)} and working capital is ${cr(risk.workingCapital)}.`
        + (risk.inventorySharePct === null ? "" : ` Inventory is ${pct(risk.inventorySharePct)} of current assets.`),
      cause: risk.cause === "inventory" ? "Most current assets are inventory, which must be sold before it can pay a bill."
        : "Too much debt and other obligations fall due within a year.",
    };
    case "leverage": return {
      title: "Debt is high for the equity base",
      evidence: (risk.debtToEquity === null ? "" : `Debt to equity is ${multiple(risk.debtToEquity)}. `) + `Equity is ${cr(risk.equity as MoneyDTO)}.`
        + (risk.debtGrowthPct === null || risk.revenueGrowthPct === null ? "" : ` Debt changed by ${pct(risk.debtGrowthPct)} last year and revenue by ${pct(risk.revenueGrowthPct)}.`),
      cause: risk.cause === "equity" ? "Losses have left too little equity to support the debt."
        : risk.cause === "debt_growth" ? "Debt has grown faster than revenue." : "Borrowing is high compared with the capital shareholders have in the business.",
    };
    case "losses": return {
      title: risk.netMarginPct < 0 ? "The company is making a loss" : "Profit margins are thin",
      evidence: `Net margin is ${pct(risk.netMarginPct)}.`
        + (risk.operatingCostPct === null ? "" : ` Operating costs take ${pct(risk.operatingCostPct)} of revenue.`)
        + (risk.interestToEbitdaPct === null ? "" : ` Interest takes ${pct(risk.interestToEbitdaPct)} of EBITDA.`),
      cause: risk.cause === "interest" ? "Interest takes at least half of operating profit." : "Operating costs leave too little profit before interest.",
    };
    case "weak-projects": return {
      title: plural(risk.count, "project") + (risk.count === 1 ? " destroys" : " destroy") + " value",
      evidence: `Their combined NPV is ${cr(risk.npv)}. ${risk.worst} is the weakest at ${cr(risk.worstNpv)}. A sale would bring ${cr(risk.exitValue)}.`,
      cause: risk.cause === "negative_cash" ? `${risk.worst} costs more to run than it earns.` : `${risk.worst} earns less than its cost of capital.`,
    };
  }
}

/** Roles to confirm. The product does not know who holds them. */
export const ownerNames: Record<ActionOwner, string> = {
  cfo: "CFO", controller: "Financial Controller", treasurer: "Treasurer", sales: "Head of Sales", operations: "Head of Operations",
  procurement: "Head of Procurement", projects: "Project Director", board: "Board",
};

const actionText: Record<ActionId, (step: PlannedAction) => string> = {
  "resolve-conflict": () => "Decide which claim on the shared cash pool to reduce",
  "complete-records": step => "Confirm the " + plural(step.count!, "missing or outdated record") + " in Data Hub",
  "reconcile-debt": () => "Reconcile balance sheet debt with the loan ledger",
  "set-covenants": step => step.count ? "Add the records needed to test " + plural(step.count, "covenant") : "Record the covenant limits from each facility agreement",
  "weekly-cash": () => "Record actual receipts and outflows each week and roll the forecast",
  "collect-receivables": step => "Collect receivables " + plural(step.count!, "day") + " sooner",
  "reduce-inventory": step => "Reduce inventory by " + plural(step.count!, "day"),
  "extend-payables": step => "Agree " + plural(step.count!, "more day") + " with suppliers",
  "open-lender-talks": step => "Open talks with lenders" + (!step.count ? "" : step.count === 1 ? " and request a waiver for the covenant breach" : " and request waivers for " + step.count + " covenant breaches"),
  "market-exit": step => "Appoint an adviser and market " + step.subject,
  "hold-capex": step => "Pause remaining capex on " + step.subject,
  "sign-terms": step => "Sign revised terms with " + plural(step.count!, "lender"),
  "review-exit": step => "Review the sale case for " + step.subject,
  "close-exit": step => "Complete the sale of " + step.subject,
  "fund-proposal": step => "Release funds for " + step.subject,
  "hold-proposal": step => "Hold " + step.subject + " until exit or collection cash arrives",
  "test-covenants": step => "Retest all " + plural(step.count!, "covenant") + " and report to lenders",
  "renew-forecast": () => "Confirm the next close and renew the 13-week cash schedule",
};
export const describeAction = (step: PlannedAction) => actionText[step.id](step);
/** What the amount beside an action means. */
export const actionAmount = ({ id }: PlannedAction) => id === "sign-terms" ? "Monthly saving" : id === "resolve-conflict" ? "Shortfall"
  : id === "fund-proposal" || id === "hold-proposal" ? "Capital" : "Cash";
