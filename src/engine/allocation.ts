import type { ProjectDTO } from "./capital";
import { ledgerPayback, presentValue, valueProposal, type ProposalDTO, type ProposalEvaluation } from "./investment";
import type { LedgerLoanDTO } from "./partial";
import { Decimal, dec, moneyAmount, round, rounded, safeDiv, type MoneyDTO, type Numeric } from "./utils";

export interface AllocationLimits {
  /** Null when no budget is set. */
  budget: Numeric | null;
  minimumCashReserve: Numeric;
  maxRiskScore: number;
  waccPct: Numeric;
}

/** The company's verified position. Null marks a figure that no verified record supplies. */
export interface CompanyPosition {
  cash: Numeric | null;
  loans: readonly Pick<LedgerLoanDTO, "lenderName" | "principalOutstanding" | "interestRatePct">[];
  dscr: number | null;
  breachedCovenants: number;
}

export interface DebtPriority {
  /** Coverage is below the 1.25× floor or a covenant is breached. */
  active: boolean;
  /** The rate saved by repaying the costliest loan. New spending has to earn more. */
  ratePct: number | null;
  lenderName: string | null;
}

const MAX_PROPOSALS = 12;
const DSCR_FLOOR = "1.25";

function atLeastZero(value: Decimal) {
  return Decimal.max(0, value);
}

export function debtPriority({ loans, dscr, breachedCovenants }: CompanyPosition): DebtPriority {
  const [costliest] = loans.filter(loan => dec(loan.principalOutstanding).gt(0))
    .sort((a, b) => dec(b.interestRatePct).cmp(a.interestRatePct));
  if (!costliest) return { active: false, ratePct: null, lenderName: null };
  return {
    active: breachedCovenants > 0 || (dscr !== null && dec(dscr).lt(DSCR_FLOOR)),
    ratePct: round(dec(costliest.interestRatePct), 4), lenderName: costliest.lenderName,
  };
}

/** Why a proposal is approved or deferred. Each deferral lists every test it failed. */
export type ProposalReason = "selected" | "risk" | "npv" | "debt" | "capital" | "displaced" | "no_limit";
export interface AllocationDecision {
  proposal: ProposalEvaluation;
  action: "approve" | "defer";
  reasons: ProposalReason[];
  /** NPV per unit of capital committed. */
  npvPerCapital: number | null;
}

export interface AllocationPlan {
  /** Cash held for the remaining capex of ledger projects that continue. */
  committedCash: MoneyDTO;
  /** What the plan may commit: the budget or the cash above the reserve, whichever is lower. */
  spendable: MoneyDTO | null;
  binding: "budget" | "reserve" | null;
  capexDeployed: MoneyDTO;
  workingCapitalDeployed: MoneyDTO;
  capitalDeployed: MoneyDTO;
  remainingBudget: MoneyDTO | null;
  remainingCash: MoneyDTO | null;
  portfolioNpv: MoneyDTO;
  /** Risk scores weighted by capital committed. */
  weightedRisk: number | null;
  combinations: number;
  feasible: number;
  debt: DebtPriority;
  decisions: AllocationDecision[];
}

function spendingLimit(limits: AllocationLimits, cash: Numeric | null, committed: Numeric = 0) {
  const reserve = dec(limits.minimumCashReserve);
  if (reserve.lt(0) || (limits.budget !== null && dec(limits.budget).lt(0))) throw new RangeError("Budget and reserve must be nonnegative");
  const headroom = cash === null ? null : atLeastZero(dec(cash).minus(reserve).minus(committed));
  const budget = limits.budget === null ? null : dec(limits.budget);
  if (budget !== null && (headroom === null || budget.lte(headroom))) return { amount: budget, binding: "budget" as const };
  return headroom === null ? { amount: null, binding: null } : { amount: headroom, binding: "reserve" as const };
}

type Valued = ReturnType<typeof valueProposal>;
type Choice = { picked: Valued[]; capital: Decimal; npv: Decimal; exposure: Decimal };

/** Test every combination that fits. The highest NPV wins, then the least capital, then the lowest risk. */
function bestCombination(candidates: readonly Valued[], limit: Decimal) {
  let best: Choice = { picked: [], capital: dec(0), npv: dec(0), exposure: dec(0) };
  let feasible = 0;
  const exposures = candidates.map(row => row.capital.mul(row.evaluation.riskScore));
  function visit(index: number, choice: Choice) {
    const next = candidates[index];
    if (!next) {
      feasible++;
      const order = choice.npv.cmp(best.npv) || best.capital.cmp(choice.capital) || best.exposure.cmp(choice.exposure);
      if (order > 0) best = choice;
      return;
    }
    const capital = choice.capital.plus(next.capital);
    if (capital.lte(limit)) visit(index + 1, {
      picked: [...choice.picked, next], capital, npv: choice.npv.plus(next.npv),
      exposure: choice.exposure.plus(exposures[index]!),
    });
    visit(index + 1, choice);
  }
  visit(0, best);
  return { best, feasible };
}

/** Choose proposals within the budget, cash reserve and risk limit. It never counts exit proceeds. */
export function planAllocation(
  proposals: readonly ProposalDTO[], limits: AllocationLimits, position: CompanyPosition, committedCash: Numeric = 0,
): AllocationPlan {
  if (proposals.length > MAX_PROPOSALS) throw new RangeError("Compare up to 12 proposals at a time");
  if (new Set(proposals.map(row => row.id)).size !== proposals.length) throw new Error("Duplicate proposal ID");
  const { amount: limit, binding } = spendingLimit(limits, position.cash, committedCash);
  const debt = debtPriority(position);

  const valued = proposals.map(proposal => {
    const result = valueProposal(proposal, limits.waccPct);
    const reasons: ProposalReason[] = [];
    if (proposal.riskScore > limits.maxRiskScore) reasons.push("risk");
    if (result.npv.lte(0)) reasons.push("npv");
    else if (debt.active && presentValue(result.flows, debt.ratePct!).lte(0)) reasons.push("debt");
    if (limit === null) reasons.push("no_limit");
    else if (result.capital.gt(limit)) reasons.push("capital");
    return { result, reasons };
  });
  const candidates = valued.filter(row => !row.reasons.length).map(row => row.result);
  const { best, feasible } = bestCombination(candidates, limit ?? dec(0));
  const capex = best.picked.reduce((sum, row) => sum.plus(row.capex), dec(0));

  return {
    committedCash: moneyAmount(dec(committedCash)), spendable: limit && moneyAmount(limit), binding,
    capexDeployed: moneyAmount(capex), workingCapitalDeployed: moneyAmount(best.capital.minus(capex)),
    capitalDeployed: moneyAmount(best.capital),
    remainingBudget: limits.budget === null ? null : moneyAmount(dec(limits.budget).minus(best.capital)),
    remainingCash: position.cash === null ? null : moneyAmount(dec(position.cash).minus(committedCash).minus(best.capital)),
    portfolioNpv: moneyAmount(best.npv), weightedRisk: rounded(safeDiv(best.exposure, best.capital), 2),
    combinations: 2 ** candidates.length, feasible, debt,
    decisions: valued.map(({ result, reasons }): AllocationDecision => {
      const selected = best.picked.includes(result);
      return {
        proposal: result.evaluation, action: selected ? "approve" : "defer",
        reasons: reasons.length ? reasons : [selected ? "selected" : "displaced"],
        npvPerCapital: rounded(safeDiv(result.npv, result.capital)),
      };
    }),
  };
}

export interface ExitTerms {
  /** Selling, closure and settlement costs as a share of the liquidation value. */
  costPct: Numeric;
  /** Months until the proceeds arrive. */
  months: number;
}

export type LedgerReason = "value" | "exit_value" | "strategic" | "risk" | "liquidity" | "debt";
export interface ProjectRecommendation {
  projectId: string;
  action: "continue" | "defer" | "exit";
  reasons: LedgerReason[];
  /** The company WACC, or the costliest loan's rate when that is higher and repayment has priority. */
  hurdlePct: number;
  /** Five years of net cash flow less remaining capex. Capital already spent is left out. */
  holdValue: number;
  /** Liquidation value after exit costs, before the wait for proceeds. */
  netProceeds: MoneyDTO;
  exitValue: number;
  /** Remaining capex that the project's own annual cash flow does not cover. */
  capexShortfall: MoneyDTO;
  paybackYears: number | null;
  discountedPaybackYears: number | null;
}

export interface PortfolioReview {
  recommendations: ProjectRecommendation[];
  /** Company cash that continuing projects still need. The allocation plan cannot spend it again. */
  committedCash: MoneyDTO;
}

const PROTECTED_IMPORTANCE = 5;

/**
 * Compare the value of keeping each ledger project with the value of selling it, then check whether its
 * remaining capex fits the risk limit and the cash above the reserve. Strategic projects claim that cash first.
 * The ledger's own five-year verdict is unchanged.
 */
export function recommendProjects(
  projects: readonly ProjectDTO[], limits: AllocationLimits, position: CompanyPosition,
  exits: Readonly<Record<string, ExitTerms>> = {},
): PortfolioReview {
  const debt = debtPriority(position);
  const wacc = dec(limits.waccPct);
  const hurdle = debt.active ? Decimal.max(wacc, debt.ratePct!) : wacc;
  const { amount: headroom } = spendingLimit({ ...limits, budget: null }, position.cash);
  let committed = dec(0);
  const review = (row: ProjectDTO): ProjectRecommendation => {
    const { costPct, months } = exits[row.id] ?? { costPct: 0, months: 0 };
    if (dec(costPct).lt(0) || dec(costPct).gt(100) || !Number.isInteger(months) || months < 0) {
      throw new RangeError("Exit costs run from 0 to 100% and take whole months");
    }
    const annual = dec(row.annualRevenue).minus(row.operatingCosts);
    const capex = dec(row.remainingCapex);
    const hold = presentValue([capex.neg(), annual, annual, annual, annual, annual], hurdle);
    const proceeds = dec(row.liquidationValue).mul(dec(100).minus(costPct)).div(100);
    const exit = proceeds.div(hurdle.div(100).plus(1).pow(dec(months).div(12)));
    const shortfall = atLeastZero(capex.minus(atLeastZero(annual)));

    let action: ProjectRecommendation["action"] = "continue";
    const reasons: LedgerReason[] = [];
    if (exit.gt(hold)) {
      reasons.push("exit_value");
      action = "exit";
      if (row.strategicImportance > PROTECTED_IMPORTANCE) {
        reasons.push("strategic");
        action = "defer";
      }
    } else {
      reasons.push("value");
      if (capex.gt(0) && row.riskScore > limits.maxRiskScore) reasons.push("risk");
      if (headroom !== null && shortfall.gt(0) && committed.plus(shortfall).gt(headroom)) reasons.push("liquidity");
      if (reasons.length > 1) action = "defer";
      else if (row.decision !== "exit") committed = committed.plus(shortfall);
    }
    if (hurdle.gt(wacc)) reasons.push("debt");
    return {
      projectId: row.id, action, reasons, hurdlePct: round(hurdle, 4), holdValue: round(hold),
      netProceeds: moneyAmount(proceeds), exitValue: round(exit), capexShortfall: moneyAmount(shortfall),
      ...ledgerPayback(row, wacc),
    };
  };
  const reviewed = new Map([...projects].sort((a, b) => b.strategicImportance - a.strategicImportance)
    .map(row => [row.id, review(row)]));
  return { recommendations: projects.map(row => reviewed.get(row.id)!), committedCash: moneyAmount(committed) };
}
