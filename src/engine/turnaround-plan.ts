import { planAllocation, recommendProjects, type AllocationLimits, type AllocationPlan, type CompanyPosition, type ExitTerms, type PortfolioReview } from "./allocation";
import type { ProjectDTO, ProjectEvaluation } from "./capital";
import type { simulateDebt } from "./debt";
import type { WeeklyFlows } from "./forecast";
import type { ProposalDTO } from "./investment";
import type { DistressGrade } from "./ratios";
import { Decimal, dec, moneyAmount, type MoneyDTO, type Numeric } from "./utils";

export type CashEntryKey = "opening" | "exits" | "exitCosts" | "workingCapital" | "prepayments" | "fees" | "projects" | "investments" | "waiting";

export interface CashPool {
  /** Verified closing cash. Null when no balance sheet is verified. */
  openingCash: Numeric | null;
  exitProceeds: Numeric;
  exitCosts: Numeric;
  workingCapital: Numeric;
  /** Principal repaid early, whether from exit proceeds or company cash. */
  prepayments: Numeric;
  fees: Numeric;
  /** Capex that continuing projects cannot fund themselves. */
  committedCapex: Numeric;
  /** Proposals the planner approves from cash that is still free. */
  investments: Numeric;
  /** Proposals that the budget covers and the remaining cash does not. */
  waiting: Numeric;
  minimumReserve: Numeric;
}

export interface CashEntry {
  key: CashEntryKey;
  module: "radar" | "survival" | "capital" | "debt";
  /** Signed. Negative entries claim cash. */
  amount: MoneyDTO;
  /** Running balance. Null while opening cash is unverified. */
  balance: MoneyDTO | null;
}

export interface CashAllocation {
  entries: CashEntry[];
  sources: MoneyDTO | null;
  claims: MoneyDTO;
  capitalClaims: MoneyDTO;
  debtClaims: MoneyDTO;
  /** Cash left after every claim. */
  closing: MoneyDTO | null;
  reserve: MoneyDTO;
  /** Cash needed to restore the reserve. Zero when the plan fits. */
  shortfall: MoneyDTO | null;
  status: "clear" | "below_reserve" | "overdrawn" | "unverified";
}

function nonnegative(value: Numeric) {
  const amount = dec(value);
  if (amount.lt(0)) throw new RangeError("Cash pool amounts must be nonnegative");
  return amount;
}

const sum = (values: readonly Decimal[]) => values.reduce((total, value) => total.plus(value), dec(0));

/**
 * One pool for every one-time cash decision. Survival and Capital add to it, and Debt Lab and Capital draw on it,
 * so the same rupee is never spent twice.
 */
export function allocateCash(pool: CashPool): CashAllocation {
  const opening = pool.openingCash === null ? null : dec(pool.openingCash);
  const lines: [CashEntryKey, CashEntry["module"], Decimal][] = [
    ["exits", "capital", nonnegative(pool.exitProceeds)],
    ["exitCosts", "capital", nonnegative(pool.exitCosts).neg()],
    ["workingCapital", "survival", nonnegative(pool.workingCapital)],
    ["prepayments", "debt", nonnegative(pool.prepayments).neg()],
    ["fees", "debt", nonnegative(pool.fees).neg()],
    ["projects", "capital", nonnegative(pool.committedCapex).neg()],
    ["investments", "capital", nonnegative(pool.investments).neg()],
    ["waiting", "capital", nonnegative(pool.waiting).neg()],
  ];
  const reserve = nonnegative(pool.minimumReserve);
  let balance = opening;
  const entries: CashEntry[] = [{ key: "opening", module: "radar", amount: moneyAmount(opening ?? dec(0)), balance: opening && moneyAmount(opening) }];
  for (const [key, module, amount] of lines) {
    balance = balance && balance.plus(amount);
    entries.push({ key, module, amount: moneyAmount(amount), balance: balance && moneyAmount(balance) });
  }
  // Selling costs reduce the proceeds. They are not a claim that competes for them.
  const claimed = (...keys: CashEntryKey[]) => sum(lines.filter(([key]) => keys.includes(key)).map(([, , amount]) => amount.neg()));
  const debt = claimed("prepayments", "fees");
  const capital = claimed("projects", "investments", "waiting");
  const claims = debt.plus(capital);
  const gap = balance && Decimal.max(0, reserve.minus(balance));
  return {
    entries, sources: balance && moneyAmount(balance.plus(claims)), claims: moneyAmount(claims),
    capitalClaims: moneyAmount(capital), debtClaims: moneyAmount(debt),
    closing: balance && moneyAmount(balance), reserve: moneyAmount(reserve),
    shortfall: gap && moneyAmount(claims.isZero() ? dec(0) : gap),
    // A company already below its reserve has no allocation conflict until a plan claims cash.
    status: balance === null ? "unverified" : claims.isZero() || gap!.isZero() ? "clear" : balance.lt(0) ? "overdrawn" : "below_reserve",
  };
}

export interface InvestmentClaims {
  review: PortfolioReview;
  allocation: AllocationPlan;
  /** Capital in proposals that management has budgeted for and the remaining cash cannot fund. */
  waiting: MoneyDTO;
  waitingProposals: string[];
}

/**
 * Approve only what the cash left by Debt Lab can fund, and measure what 03 CAPITAL was counting on.
 * A stated budget is that expectation. Without one it is the company's own cash before the debt plan draws on it.
 */
export function claimInvestments(
  proposals: readonly ProposalDTO[], projects: readonly ProjectDTO[], limits: AllocationLimits,
  position: CompanyPosition, cashBeforePlan: Numeric | null, exits: Readonly<Record<string, ExitTerms>> = {},
): InvestmentClaims {
  const review = recommendProjects(projects, limits, position, exits);
  const allocation = planAllocation(proposals, limits, position, review.committedCash);
  const expected = limits.budget === null
    ? planAllocation(proposals, limits, { ...position, cash: cashBeforePlan }, review.committedCash)
    : planAllocation(proposals, limits, { ...position, cash: null });
  const approved = new Set(allocation.decisions.filter(row => row.action === "approve").map(row => row.proposal.id));
  return {
    review, allocation, waiting: moneyAmount(Decimal.max(0, dec(expected.capitalDeployed).minus(allocation.capitalDeployed))),
    waitingProposals: expected.decisions.filter(row => row.action === "approve" && !approved.has(row.proposal.id)).map(row => row.proposal.name),
  };
}

type DebtImpact = Pick<ReturnType<typeof simulateDebt>, "appliedPaydown" | "unappliedCash" | "fees" | "cashFromBalance">;
export const noDebtPlan: DebtImpact = { appliedPaydown: 0, unappliedCash: 0, fees: 0, cashFromBalance: 0 };

/** Proceeds and selling costs of every project marked for exit. */
export function exitCash(projects: readonly Pick<ProjectDTO, "id" | "name" | "decision" | "liquidationValue">[], exits: Readonly<Record<string, ExitTerms>> = {}) {
  const selected = projects.filter(row => row.decision === "exit").map(row => {
    const { costPct, months } = exits[row.id] ?? { costPct: 0, months: 0 };
    const costs = dec(row.liquidationValue).mul(costPct).div(100);
    return { name: row.name, months, proceeds: dec(row.liquidationValue), costs };
  });
  return {
    proceeds: moneyAmount(sum(selected.map(row => row.proceeds))), costs: moneyAmount(sum(selected.map(row => row.costs))),
    receipts: selected.map(row => ({ name: row.name, months: row.months, amount: moneyAmount(row.proceeds.minus(row.costs)) })),
  };
}

export interface PlanCash {
  /** Exit proceeds after costs, and the months until each arrives. */
  receipts: readonly { months: number; amount: Numeric }[];
  debt: DebtImpact;
  investments: Numeric;
}

/**
 * Add the plan's one-time cash to the weekly forecast. Exit proceeds first settle the paydown and fees assigned to
 * them, and only the rest reaches the company. Approved proposals are paid in the first week.
 * Debt Lab payments from company cash already sit in the restructured debt service.
 */
export function addPlanCash<Row extends WeeklyFlows>(weeks: readonly Row[], { receipts, debt, investments }: PlanCash) {
  let owed = dec(debt.appliedPaydown).plus(debt.fees).minus(debt.cashFromBalance);
  const rows = weeks.map((row, index) => ({ ...row, planInflows: dec(0), planOutflows: index ? dec(0) : dec(investments) }));
  let later = dec(0);
  for (const { months, amount } of [...receipts].sort((a, b) => a.months - b.months)) {
    const settled = Decimal.min(owed, amount);
    owed = owed.minus(settled);
    const surplus = dec(amount).minus(settled);
    const row = rows[dec(months).mul(365).div(84).floor().toNumber()];
    if (row) row.planInflows = row.planInflows.plus(surplus);
    else later = later.plus(surplus);
  }
  // Selling costs can leave the proceeds short of the paydown. The company funds the gap.
  rows[0]!.planOutflows = rows[0]!.planOutflows.plus(owed);
  return {
    weeks: rows.map(row => ({ ...row, planInflows: row.planInflows.toFixed(2), planOutflows: row.planOutflows.toFixed(2) })),
    /** Net proceeds expected after the last week. */
    afterHorizon: moneyAmount(later),
  };
}

export interface TurnaroundOutcome {
  grade: DistressGrade | null;
  /** The first week with negative cash. Null means none within the horizon, and undefined means no forecast. */
  shortfallWeek: number | null | undefined;
  closingCash: number | null;
  totalDebt: MoneyDTO | null;
  monthlyDebtService: MoneyDTO | null;
  dscr: number | null;
  /** Null when no covenant could be tested. */
  breachedCovenants: number | null;
  /** NPV of projects kept, plus approved proposals. Null without either. */
  portfolioNpv: MoneyDTO | null;
}

/** NPV of the projects that stay in the portfolio plus newly approved proposals. */
export function portfolioValue(projects: readonly Pick<ProjectEvaluation, "npv" | "decision">[], approvedNpv: Numeric = 0): MoneyDTO | null {
  if (!projects.length && dec(approvedNpv).isZero()) return null;
  return moneyAmount(sum(projects.filter(row => row.decision !== "exit").map(row => dec(row.npv))).plus(approvedNpv));
}

export type Direction = "better" | "worse" | "same";

/** Direction of each combined figure against the baseline. Null when either side is unavailable. */
export function compareTurnaround(before: TurnaroundOutcome, after: TurnaroundOutcome): Record<keyof TurnaroundOutcome, Direction | null> {
  const order = (a: Numeric | null, b: Numeric | null, lowerIsBetter = false): Direction | null => {
    if (a === null || b === null) return null;
    const change = dec(b).cmp(a) * (lowerIsBetter ? -1 : 1);
    return change > 0 ? "better" : change < 0 ? "worse" : "same";
  };
  // A forecast with no shortfall ranks after every week it covers.
  const week = (value: number | null | undefined) => value === undefined ? null : value ?? Number.MAX_SAFE_INTEGER;
  const grade = (value: DistressGrade | null) => value && value.charCodeAt(0);
  return {
    grade: order(grade(before.grade), grade(after.grade), true),
    shortfallWeek: order(week(before.shortfallWeek), week(after.shortfallWeek)),
    closingCash: order(before.closingCash, after.closingCash),
    totalDebt: order(before.totalDebt, after.totalDebt, true),
    monthlyDebtService: order(before.monthlyDebtService, after.monthlyDebtService, true),
    dscr: order(before.dscr, after.dscr),
    breachedCovenants: order(before.breachedCovenants, after.breachedCovenants, true),
    portfolioNpv: order(before.portfolioNpv, after.portfolioNpv),
  };
}
